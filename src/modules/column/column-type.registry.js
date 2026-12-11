const NUMBER_FORMAT_PATTERNS = Object.freeze({
    INTEGER: /^-?\d+$/,
    DECIMAL: /^-?\d+(?:\.\d+)?$/
})

const isValidISODate = (value) => {
    if (typeof value !== 'string') return false

    const date = new Date(value)

    return (
        Number.isFinite(date.getTime()) &&
        date.toISOString() === value
    )
}

const getDateAtTimeZone = (value, timeZone) => {
    if (!value) return null

    const date = value instanceof Date ? value : new Date(value)

    if (!Number.isFinite(date.getTime())) return null

    const resolvedTimeZone = timeZone ?? process.env.APP_TIMEZONE ?? 'UTC'

    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: resolvedTimeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date)

    const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]))

    return `${dateParts.year}-${dateParts.month}-${dateParts.day}T00:00:00.000Z`
}

const DATE_MODE_REGISTRY = {
    MANUAL: {
        getInitialValue: ({ settings }) => {
            return settings?.date?.default_value ?? null
        },

        validateSettings: ({ settings }) => {
            const defaultValue = settings?.date?.default_value

            if (defaultValue !== undefined && !isValidISODate(defaultValue)) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O valor padrão deve ser uma data ISO 8601 válida.'
                }
            }

            return null
        }
    },

    TODAY_ON_CREATE: {
        getInitialValue: ({ context }) => {
            return getDateAtTimeZone(context?.createdAt, context?.timeZone)
        },

        validateSettings: ({ settings }) => {
            if (settings?.date?.default_value !== undefined) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O modo TODAY_ON_CREATE não aceita valor padrão configurável.'
                }
            }

            return null
        }
    },

    ITEM_CREATED_AT: {
        getInitialValue: () => null,

        validateSettings: ({ settings }) => {
            if (settings?.date?.default_value !== undefined) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O modo ITEM_CREATED_AT não aceita valor padrão.'
                }
            }

            return null
        }
    },

    COMPLETION_DATE: {
        getInitialValue: () => null,

        validateSettings: ({ settings }) => {
            if (settings?.date?.default_value !== undefined) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O modo COMPLETION_DATE não aceita valor padrão configurável.'
                }
            }

            return null
        }
    }
}

const COLUMN_TYPE_REGISTRY = {
    TEXT: {
        settingsKey: 'text',

        getDefaultValue: (settings) => settings?.text?.default_value ?? null
    },

    LONG_TEXT: {
        settingsKey: 'long_text',

        getDefaultValue: (settings) => settings?.long_text?.default_value ?? null
    },

    SELECT: {
        settingsKey: 'select',

        getDefaultValue: (settings) => settings?.select?.default_value ?? null,

        validateSettings: ({ settings, options }) => {
            const defaultValue = settings?.select?.default_value

            if (defaultValue === undefined || options === undefined) {
                return null
            }

            if (!Array.isArray(options) || !options.includes(defaultValue)) {
                return {
                    path: ['select', 'default_value'],
                    message: 'O valor padrão precisa corresponder a uma das opções cadastradas.'
                }
            }

            return null
        }
    },

    NUMBER: {
        settingsKey: 'number',

        getDefaultValue: (settings) => settings?.number?.default_value ?? null,

        validateSettings: ({ settings }) => {
            const format = settings?.number?.format
            const defaultValue = settings?.number?.default_value

            const pattern = NUMBER_FORMAT_PATTERNS[format]

            if (!pattern) {
                return {
                    path: ['number', 'format'],
                    message: 'O formato numérico deve ser INTEGER ou DECIMAL.'
                }
            }

            if (defaultValue !== undefined && (typeof defaultValue !== 'string' || !pattern.test(defaultValue))) {
                return {
                    path: ['number', 'default_value'],
                    message: format === 'INTEGER'
                        ? 'O valor padrão deve ser um número inteiro válido.'
                        : 'O valor padrão deve ser um número decimal válido.'
                }
            }

            return null
        }
    },

    DATE: {
        settingsKey: 'date',

        getDefaultValue: (settings, context = {}) => {
            const modeDefinition = DATE_MODE_REGISTRY[settings?.date?.mode]

            return modeDefinition?.getInitialValue({
                settings,
                context
            }) ?? null
        },

        validateSettings: ({ settings }) => {
            const mode = settings?.date?.mode
            const modeDefinition = DATE_MODE_REGISTRY[mode]
            const statusColumnId = settings?.date?.status_column_id

            if (!modeDefinition) {
                return {
                    path: ['date', 'mode'],
                    message: `O modo da coluna DATE deve ser um dos seguintes: ${Object.keys(DATE_MODE_REGISTRY).join(', ')}.`
                }
            }

            if (mode === 'COMPLETION_DATE') {
                if (!Number.isInteger(statusColumnId) || statusColumnId <= 0) {
                    return {
                        path: ['date', 'status_column_id'],
                        message: 'O modo COMPLETION_DATE exige o ID de uma coluna STATUS válida.'
                    }
                }
            } else if (statusColumnId !== undefined) {
                return {
                    path: ['date', 'status_column_id'],
                    message: 'A associação com STATUS só pode ser utilizada no modo COMPLETION_DATE.'
                }
            }

            return modeDefinition.validateSettings?.({
                settings
            }) ?? null
        }
    }
}

const getColumnTypeDefinition = (dataType) => {
    return COLUMN_TYPE_REGISTRY[dataType] ?? null
}

const getColumnSettingsValidationIssue = ({ dataType, settings, options }) => {
    if (settings == null) return null

    const definition = dataType
        ? getColumnTypeDefinition(dataType)
        : Object.values(COLUMN_TYPE_REGISTRY).find(({ settingsKey }) => Object.prototype.hasOwnProperty.call(settings, settingsKey))

    if (!definition || !Object.prototype.hasOwnProperty.call(settings, definition.settingsKey)) {
        return {
            path: [],
            message: 'As configurações não correspondem ao tipo da coluna.'
        }
    }

    return definition.validateSettings?.({
        settings,
        options
    }) ?? null
}

const getColumnDefaultValue = (dataType, settings, context = {}) => {
    const definition = getColumnTypeDefinition(dataType)

    if (!definition || settings == null) return null

    return definition.getDefaultValue?.(settings, context) ?? null
}

module.exports = {
    COLUMN_TYPE_REGISTRY,
    DATE_MODE_REGISTRY,
    getColumnTypeDefinition,
    getColumnSettingsValidationIssue,
    getColumnDefaultValue,
    getDateAtTimeZone
}