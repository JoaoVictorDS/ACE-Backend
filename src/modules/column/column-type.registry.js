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