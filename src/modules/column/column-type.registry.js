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

        getDefaultValue: (settings) => settings?.date?.default_value ?? null,

        validateSettings: ({ settings }) => {
            const mode = settings?.date?.mode
            const defaultValue = settings?.date?.default_value

            if (!['MANUAL', 'ITEM_CREATED_AT'].includes(mode)) {
                return {
                    path: ['date', 'mode'],
                    message: 'O modo da coluna DATE deve ser MANUAL ou ITEM_CREATED_AT.'
                }
            }

            if (mode === 'ITEM_CREATED_AT' && defaultValue !== undefined) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O modo ITEM_CREATED_AT não aceita valor padrão.'
                }
            }

            if (mode === 'MANUAL' && defaultValue !== undefined && !isValidISODate(defaultValue)) {
                return {
                    path: ['date', 'default_value'],
                    message: 'O valor padrão deve ser uma data ISO 8601 válida.'
                }
            }

            return null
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

const getColumnDefaultValue = (dataType, settings) => {
    const definition = getColumnTypeDefinition(dataType)

    if (!definition || settings == null) return null

    return definition.getDefaultValue?.(settings) ?? null
}

module.exports = {
    COLUMN_TYPE_REGISTRY,
    getColumnTypeDefinition,
    getColumnSettingsValidationIssue,
    getColumnDefaultValue
}