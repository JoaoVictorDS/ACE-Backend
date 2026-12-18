const { z } = require('zod')
const { board_id, column_id, name, force, new_order } = require('../../shared/validators/common.fields')
const { getColumnSettingsValidationIssue, DEADLINE_HOLIDAY_SOURCES } = require('./column-type.registry')

const ColumnTypesEnum = z.enum([
    'TEXT',
    'LONG_TEXT',
    'SELECT',
    'USER',
    'DATE',
    'DEADLINE',
    'NUMBER',
    'FORMULA',
    'STATUS',
], {
    error: (issue) => issue.input === undefined
        ? 'O campo "data_type" é obrigatório'
        : 'Tipo inválido em "data_type". Use "TEXT", "LONG_TEXT", "SELECT", "USER", "DATE", "DEADLINE", "NUMBER", "FORMULA" ou "STATUS"'
})

const BoardRolesEnum = z.enum(['VIEWER', 'EDITOR'])

const textColumnSettingsSchema = z.object({
    version: z.literal(1),
    text: z.object({
        default_value: z.string()
            .trim()
            .min(1, 'O valor padrão de TEXT não pode ser vazio')
    }).strict()
}).strict()

const longTextColumnSettingsSchema = z.object({
    version: z.literal(1),
    long_text: z.object({
        default_value: z.string()
            .trim()
            .min(1, 'O valor padrão de LONG_TEXT não pode ser vazio')
    }).strict()
}).strict()

const selectColumnSettingsSchema = z.object({
    version: z.literal(1),
    select: z.object({
        default_value: z.string()
            .trim()
            .min(1, 'O valor padrão de SELECT não pode ser vazio')
    }).strict()
}).strict()

const numberColumnSettingsSchema = z.object({
    version: z.literal(1),
    number: z.object({
        format: z.enum(['INTEGER', 'DECIMAL'], {
            error: 'O formato numérico deve ser INTEGER ou DECIMAL.'
        }),
        default_value: z.string()
            .trim()
            .min(1, 'O valor padrão de NUMBER não pode ser vazio')
            .optional()
    }).strict()
}).strict()

const dateColumnSettingsSchema = z.object({
    version: z.literal(1),
    date: z.object({
        mode: z.enum([
            'MANUAL',
            'ITEM_CREATED_AT',
            'TODAY_ON_CREATE',
            'COMPLETION_DATE'
        ], {
            error: 'Modo inválido para a coluna DATE.'
        }),

        default_value: z.string()
            .min(1, 'O valor padrão de DATE não pode ser vazio')
            .optional(),

        status_column_id: z.number()
            .int()
            .positive('O ID da coluna STATUS deve ser positivo.')
            .optional()

    }).strict()
}).strict().superRefine(({ date }, ctx) => {
    if (date.mode === 'COMPLETION_DATE' && date.status_column_id === undefined) {
        ctx.addIssue({
            code: 'custom',
            path: ['date', 'status_column_id'],
            message: 'O modo COMPLETION_DATE exige uma coluna STATUS associada.'
        })
    }

    if (date.mode !== 'COMPLETION_DATE' && date.status_column_id !== undefined) {
        ctx.addIssue({
            code: 'custom',
            path: ['date', 'status_column_id'],
            message: 'A associação com STATUS só pode ser utilizada no modo COMPLETION_DATE.'
        })
    }
})

const deadlineColumnSettingsSchema = z.object({
    version: z.literal(1),

    deadline: z.object({
        number_column_id: z.number()
            .int()
            .positive('O ID da coluna NUMBER deve ser positivo.')
            .optional(),

        status_column_id: z.number()
            .int()
            .positive('O ID da coluna STATUS deve ser positivo.')
            .optional(),

        include_start_date: z.boolean(),

        count_weekends: z.boolean(),

        holiday_sources: z.array(
            z.enum(DEADLINE_HOLIDAY_SOURCES, {
                error: 'Fonte de feriado inválida.'
            })
        )
    }).strict()
}).strict()

const statusColumnSettingsSchema = z.object({
    version: z.literal(1),

    status: z.object({
        default_value: z.enum([
            'NOT_STARTED',
            'IN_PROGRESS',
            'WAITING',
            'BLOCKED',
            'COMPLETED',
            'CANCELED'
        ], {
            error: 'Valor inicial inválido para a coluna STATUS.'
        })
    }).strict()
}).strict()

const userColumnSettingsSchema = z.object({
    version: z.literal(1),

    user: z.object({
        default_value: z.array(
            z.number().int().positive()
        )
            .min(1, 'Selecione pelo menos um usuário.')
            .refine(
                userIds => new Set(userIds).size === userIds.length,
                'Não é permitido repetir usuários no valor inicial.'
            )
    }).strict()
}).strict()

const columnSettingsSchema = z.union([
    textColumnSettingsSchema,
    longTextColumnSettingsSchema,
    selectColumnSettingsSchema,
    numberColumnSettingsSchema,
    dateColumnSettingsSchema,
    deadlineColumnSettingsSchema,
    statusColumnSettingsSchema,
    userColumnSettingsSchema
]).nullable().optional()

const columnBodyFields = {
    name,

    data_type: z.preprocess(
        (val) => (typeof val === 'string' ? val.toUpperCase() : val),
        ColumnTypesEnum
    ),

    options: z.array(z.string().trim().min(1, 'As opções não podem ser vazias')).optional(),

    formula_expression: z.string().trim().optional(),

    settings: columnSettingsSchema,
}

const validateColumnSettings = (data, ctx) => {
    const issue = getColumnSettingsValidationIssue({
        dataType: data.data_type,
        settings: data.settings,
        options: data.options
    })

    if (!issue) return

    ctx.addIssue({
        code: 'custom',
        path: ['settings', ...issue.path],
        message: issue.message
    })
}

const applyColumnRefinements = (schema) => schema
    .refine(data => {
        if (data.data_type === 'SELECT') return Array.isArray(data.options) && data.options.length > 0
        return true
    }, { message: 'O tipo SELECT exige um array de opções ("options") válidas', path: ['options'] })
    .refine(data => {
        if (data.data_type === 'FORMULA') return !!data.formula_expression
        return true
    }, { message: 'O tipo FORMULA exige uma expressão ("formula_expression") válida', path: ['formula_expression'] })
    .refine(data => {
        if (data.data_type === 'STATUS') {
            return data.options === undefined
        }

        return true
    }, {
        message: 'O tipo STATUS não aceita opções personalizadas.',
        path: ['options']
    })
    .refine(data => {
        if (data.data_type === 'STATUS') {
            return data.formula_expression === undefined
        }

        return true
    }, {
        message: 'O tipo STATUS não aceita expressão de fórmula.',
        path: ['formula_expression']
    })
    .superRefine(validateColumnSettings)

const createColumnSchema = {
    params: z.object({ board_id }),

    body: applyColumnRefinements(z.object({ ...columnBodyFields }))
}

const updateColumnSchema = {
    params: z.object({ column_id }),

    body: applyColumnRefinements(z.object({ ...columnBodyFields }).partial())
}

const moveColumnSchema = {
    params: z.object({ column_id }),

    body: z.object({ new_order })
}

const listColumnsSchema = {
    params: z.object({ board_id })
}

const deleteColumnSchema = {
    params: z.object({ column_id }),
    query: z.object({ force })
}

const restrictionItemSchema = z.object({
    user_id: z.preprocess(
        (val) => (val === 'null' || val === '' ? null : val),
        z.number().int().positive().nullable()
    ).optional(),

    board_role: z.preprocess(
        (val) => typeof val === 'string' ? (val === 'null' || val === '' ? null : val.toUpperCase()) : val,
        BoardRolesEnum.nullable()
    ).optional(),

    can_view: z.boolean().default(true),

    can_edit: z.boolean().default(false),
})
    .refine(data => {
        const hasUser = data.user_id !== undefined && data.user_id !== null
        const hasRole = data.board_role !== undefined && data.board_role !== null
        return (hasUser && !hasRole) || (!hasUser && hasRole)
    }, { message: 'A restrição deve ser aplicada a um usuário ou a um cargo, nunca a ambos ou a nenhum.' })
    .refine(data => {
        return !data.can_edit || data.can_view
    }, { message: 'Não é possível permitir edição sem permitir visualização.' })

const updateColumnRestrictionsSchema = {
    params: z.object({ column_id }),

    body: z.object({ restrictions: z.array(restrictionItemSchema) })
}

module.exports = {
    createColumnSchema,
    updateColumnSchema,
    moveColumnSchema,
    listColumnsSchema,
    deleteColumnSchema,
    updateColumnRestrictionsSchema
}