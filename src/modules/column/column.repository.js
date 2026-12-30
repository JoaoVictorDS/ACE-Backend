const prisma = require('../../config/prisma')

const ColumnRepository = {

    async findPermissionContext(columnId) {
        return prisma.column.findUnique({
            where: { id: columnId },
            select: {
                board_id: true,
                board: { select: { workspace_id: true, creator_id: true } }
            }
        })
    },

    async findById(columnId) {
        return prisma.column.findUnique({
            where: { id: columnId },
            include: {
                restrictions: {
                    orderBy: [
                        { order: 'asc' },
                        { id: 'asc' }
                    ]
                }
            }
        })
    },

    async findByIdBasic(columnId, tx = null) {
        const client = tx || prisma

        return client.column.findUnique({
            where: { id: columnId }
        })
    },

    async findByBoard(boardId) {
        return prisma.column.findMany({
            where: { board_id: boardId },
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            include: {
                restrictions: {
                    orderBy: [
                        { order: 'asc' },
                        { id: 'asc' }
                    ]
                }
            }
        })
    },

    async findByBoardForInitialization(boardId, tx = null) {
        const client = tx || prisma

        return client.column.findMany({
            where: {
                board_id: boardId,
                deleted_at: null
            },
            select: {
                id: true,
                data_type: true,
                settings: true
            },
            orderBy: [{ order: 'asc' }, { id: 'asc' }]
        })
    },

    async findByIdForValueValidation(columnId, tx = null) {
        const client = tx || prisma

        return client.column.findUnique({
            where: { id: columnId },
            select: {
                id: true,
                name: true,
                data_type: true,
                options: true,
                settings: true
            }
        })
    },

    async findMaxOrder(boardId, tx = null) {
        const client = tx || prisma

        const result = await client.column.findFirst({
            where: { board_id: boardId },
            orderBy: { order: 'desc' },
            select: { order: true }
        })
        return result ? result.order + 1 : 0
    },

    async create(data) {
        return prisma.column.create({ data })
    },

    async update(columnId, data, tx = null) {
        const client = tx || prisma

        return client.column.update({
            where: { id: columnId },
            data
        })
    },

    async findColumnIdsByBoards(boardIds, tx = null) {
        const client = tx || prisma

        return client.column.findMany({
            where: { board_id: { in: boardIds } },
            select: { id: true }
        })
    },

    async findActiveCompletionDateColumnsByStatusColumn(statusColumnId, boardId, tx = null) {
        const client = tx || prisma

        return client.column.findMany({
            where: {
                board_id: boardId,
                data_type: 'DATE',
                deleted_at: null,
                AND: [
                    {
                        settings: {
                            path: ['date', 'mode'],
                            equals: 'COMPLETION_DATE'
                        }
                    },
                    {
                        settings: {
                            path: ['date', 'status_column_id'],
                            equals: statusColumnId
                        }
                    }
                ]
            },
            select: {
                id: true,
                name: true,
                data_type: true
            },
            orderBy: { id: 'asc' }
        })
    },

    async findActiveDeadlineColumnsByStatusColumn(statusColumnId, boardId, tx = null) {
        const client = tx || prisma

        return client.column.findMany({
            where: {
                board_id: boardId,
                data_type: 'DEADLINE',
                deleted_at: null,
                settings: {
                    path: ['deadline', 'status_column_id'],
                    equals: statusColumnId
                }
            },
            select: {
                id: true,
                name: true,
                data_type: true
            },
            orderBy: { id: 'asc' }
        })
    },

    async findActiveDeadlineColumnsByNumberColumn(numberColumnId, boardId, tx = null) {
        const client = tx || prisma

        return client.column.findMany({
            where: {
                board_id: boardId,
                data_type: 'DEADLINE',
                deleted_at: null,
                settings: {
                    path: ['deadline', 'number_column_id'],
                    equals: numberColumnId
                }
            },
            select: {
                id: true,
                name: true,
                data_type: true,
                settings: true
            },
            orderBy: { id: 'asc' }
        })
    },

    async softDelete(columnId, tx = null) {
        const client = tx || prisma

        return client.column.update({
            where: { id: columnId },
            data: { deleted_at: new Date() }
        })
    },

    async softDeleteByBoards(boardIds, timestamp, tx = null) {
        const client = tx || prisma

        return client.column.updateMany({
            where: {
                board_id: { in: boardIds },
                deleted_at: null
            },
            data: { deleted_at: timestamp }
        })
    },

    async restore(columnId, tx = null) {
        const client = tx || prisma

        return client.column.update({
            where: { id: columnId },
            data: { deleted_at: null }
        })
    },

    async restoreMany(columnIds, tx = null) {
        const client = tx || prisma

        return client.column.updateMany({
            where: { id: { in: columnIds } },
            data: { deleted_at: null }
        })
    },

    async delete(columnId) {
        return prisma.column.delete({
            where: { id: columnId }
        })
    },

    async decrementOrderAfter(boardId, fromOrder, tx = null) {
        const client = tx || prisma

        return client.column.updateMany({
            where: {
                board_id: boardId,
                order: { gt: fromOrder }
            },
            data: { order: { decrement: 1 } }
        })
    },

    async incrementOrderRange(boardId, fromOrder, toOrder) {
        return prisma.column.updateMany({
            where: {
                board_id: boardId,
                order: {
                    gte: toOrder,
                    lt: fromOrder
                }
            },
            data: { order: { increment: 1 } }
        })
    },

    async decrementOrderRange(boardId, fromOrder, toOrder) {
        return prisma.column.updateMany({
            where: {
                board_id: boardId,
                order: {
                    gt: fromOrder,
                    lte: toOrder
                }
            },
            data: { order: { decrement: 1 } }
        })
    },

    async updateOrder(columnId, newOrder, tx = null) {
        const client = tx || prisma

        return client.column.update({
            where: { id: columnId },
            data: { order: newOrder }
        })
    },

    async countByBoard(boardId) {
        return prisma.column.count({
            where: { board_id: boardId }
        })
    },

    async countActiveCompletionDateReferences(statusColumnId, tx = null) {
        const client = tx || prisma

        return client.column.count({
            where: {
                data_type: 'DATE',
                deleted_at: null,
                AND: [
                    {
                        settings: {
                            path: ['date', 'mode'],
                            equals: 'COMPLETION_DATE'
                        }
                    },
                    {
                        settings: {
                            path: ['date', 'status_column_id'],
                            equals: statusColumnId
                        }
                    }
                ]
            }
        })
    },

    async countActiveDeadlineNumberReferences(numberColumnId, tx = null) {
        const client = tx || prisma

        return client.column.count({
            where: {
                data_type: 'DEADLINE',
                deleted_at: null,
                settings: {
                    path: ['deadline', 'number_column_id'],
                    equals: numberColumnId
                }
            }
        })
    },

    async countActiveDeadlineStatusReferences(statusColumnId, tx = null) {
        const client = tx || prisma

        return client.column.count({
            where: {
                data_type: 'DEADLINE',
                deleted_at: null,
                settings: {
                    path: ['deadline', 'status_column_id'],
                    equals: statusColumnId
                }
            }
        })
    },

    async createRestrictions(restrictions, tx = null) {
        const client = tx || prisma

        return client.columnRestriction.createMany({
            data: restrictions
        })
    },

    async findRestrictions(columnId, tx = null) {
        const client = tx || prisma

        return client.columnRestriction.findMany({
            where: { column_id: columnId },
            orderBy: [
                { order: 'asc' },
                { id: 'asc' }
            ]
        })
    },

    async deleteRestrictions(columnId, tx = null) {
        const client = tx || prisma

        return client.columnRestriction.deleteMany({
            where: { column_id: columnId }
        })
    },

}

module.exports = ColumnRepository