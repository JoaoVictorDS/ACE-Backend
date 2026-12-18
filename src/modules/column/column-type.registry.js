const appConfig = require('../../config/app.config')

const NUMBER_FORMAT_PATTERNS = Object.freeze({
    INTEGER: /^-?\d+$/,
    DECIMAL: /^-?\d+(?:\.\d+)?$/
})

const STATUS_VALUES = Object.freeze([
    'NOT_STARTED',
    'IN_PROGRESS',
    'WAITING',
    'BLOCKED',
    'COMPLETED',
    'CANCELED'
])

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

    const resolvedTimeZone = timeZone ?? appConfig.timeZone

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

const DEADLINE_HOLIDAY_SOURCES = Object.freeze([
    'NATIONAL',
    'STATE',
    'CUSTOM'
])

const isValidOptionalColumnId = (columnId) => {
    return columnId === undefined || (
        Number.isInteger(columnId) &&
        columnId > 0
    )
}

const isValidHolidaySources = (holidaySources) => {
    return (
        Array.isArray(holidaySources) &&
        new Set(holidaySources).size === holidaySources.length &&
        holidaySources.every(source => DEADLINE_HOLIDAY_SOURCES.includes(source))
    )
}

const getDeadlineSettingsValidationIssue = ({ settings }) => {
    const deadlineSettings = settings?.deadline

    if (!deadlineSettings || typeof deadlineSettings !== 'object' || Array.isArray(deadlineSettings)) {
        return {
            path: ['deadline'],
            message: 'As configurações da coluna DEADLINE são inválidas.'
        }
    }

    const { number_column_id, status_column_id, include_start_date, count_weekends, holiday_sources } = deadlineSettings

    if (!isValidOptionalColumnId(number_column_id)) {
        return {
            path: ['deadline', 'number_column_id'],
            message: 'A associação com NUMBER deve informar um ID de coluna inteiro positivo.'
        }
    }

    if (!isValidOptionalColumnId(status_column_id)) {
        return {
            path: ['deadline', 'status_column_id'],
            message: 'A associação com STATUS deve informar um ID de coluna inteiro positivo.'
        }
    }

    if (typeof include_start_date !== 'boolean') {
        return {
            path: ['deadline', 'include_start_date'],
            message: 'A configuração include_start_date deve ser um valor booleano.'
        }
    }

    if (typeof count_weekends !== 'boolean') {
        return {
            path: ['deadline', 'count_weekends'],
            message: 'A configuração count_weekends deve ser um valor booleano.'
        }
    }

    if (!isValidHolidaySources(holiday_sources)) {
        return {
            path: ['deadline', 'holiday_sources'],
            message: 'As fontes de feriados informadas são inválidas.'
        }
    }

    return null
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
    },

    STATUS: {
        settingsKey: 'status',

        getDefaultValue: (settings) => settings?.status?.default_value ?? null,

        validateSettings: ({ settings }) => {
            const defaultValue = settings?.status?.default_value

            if (defaultValue === undefined || STATUS_VALUES.includes(defaultValue)) {
                return null
            }

            return {
                path: ['status', 'default_value'],
                message: 'O valor inicial deve corresponder a um dos status válidos.'
            }
        }
    },

    USER: {
        settingsKey: 'user',

        getDefaultValue: (settings) => {
            const userIds = settings?.user?.default_value

            return Array.isArray(userIds) && userIds.length > 0
                ? userIds.join(', ')
                : null
        },

        validateSettings: ({ settings }) => {
            const userIds = settings?.user?.default_value

            if (!Array.isArray(userIds) || userIds.length === 0 || !userIds.every(id => Number.isInteger(id) && id > 0) || new Set(userIds).size !== userIds.length) {
                return {
                    path: ['user', 'default_value'],
                    message: 'O valor inicial deve conter IDs de usuários válidos e sem duplicatas.'
                }
            }

            return null
        }
    },

    DEADLINE: {
        settingsKey: 'deadline',

        validateSettings: getDeadlineSettingsValidationIssue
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
    DEADLINE_HOLIDAY_SOURCES,
    NUMBER_FORMAT_PATTERNS,
    STATUS_VALUES,
    getColumnTypeDefinition,
    getColumnSettingsValidationIssue,
    getColumnDefaultValue,
    getDateAtTimeZone
}