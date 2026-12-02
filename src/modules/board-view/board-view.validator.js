
const { z } = require('zod')
const { board_id, view_id, name, new_order } = require('../../shared/validators/common.fields')

const filterConditionSchema = z.object({
    column_id: z.coerce.number().int().positive(),

    operator: z.string()
        .trim()
        .min(1)
        .transform(value => value.toLowerCase()),

    value: z.unknown().optional()
})

const filtersSchema = z.object({
    version: z.literal(1),

    logic: z.preprocess(
        value => typeof value === 'string' ? value.toUpperCase() : value,
        z.enum(['AND', 'OR'])
    ),

    conditions: z.array(filterConditionSchema)
})

const createBoardViewSchema = {
    params: z.object({ board_id }),

    body: z.object({
        name,
        filters: filtersSchema.optional()
    })
}

const listBoardViewsSchema = {
    params: z.object({ board_id })
}

const updateBoardViewSchema = {
    params: z.object({ view_id }),

    body: z.object({
        name,
        filters: filtersSchema
    }).partial()
}

const moveBoardViewSchema = {
    params: z.object({ view_id }),

    body: z.object({ new_order })
}

const deleteBoardViewSchema = {
    params: z.object({ view_id })
}

module.exports = {
    createBoardViewSchema,
    listBoardViewsSchema,
    updateBoardViewSchema,
    moveBoardViewSchema,
    deleteBoardViewSchema
}
