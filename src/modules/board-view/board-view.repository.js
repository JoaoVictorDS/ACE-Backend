
const prisma = require('../../config/prisma')

const BoardViewRepository = {

    async create(boardId, name, creatorId, filters, order, tx = null) {
        const client = tx || prisma

        return client.boardView.create({
            data: {
                board_id: boardId,
                name,
                creator_id: creatorId,
                filters,
                order
            },
            include: {
                creator: {
                    select: { id: true, name: true }
                }
            }
        })
    },

    async findPermissionContext(viewId) {
        return prisma.boardView.findFirst({
            where: {
                id: viewId,
                board: { deleted_at: null }
            },
            select: {
                board_id: true,
                board: {
                    select: {
                        workspace_id: true,
                        creator_id: true
                    }
                }
            }
        })
    },

    async findByBoard(boardId, tx = null) {
        const client = tx || prisma

        return client.boardView.findMany({
            where: {
                board_id: boardId,
                board: { deleted_at: null }
            },
            select: {
                id: true,
                name: true,
                order: true
            },
            orderBy: [
                { order: 'asc' },
                { id: 'asc' }
            ]
        })
    },

    async findById(id, tx = null) {
        const client = tx || prisma

        return client.boardView.findUnique({
            where: { id },
            include: {
                creator: {
                    select: { id: true, name: true }
                }
            }
        })
    },

    async findByBoardAndName(boardId, name, tx = null) {
        const client = tx || prisma

        return client.boardView.findUnique({
            where: {
                board_id_name: {
                    board_id: boardId,
                    name
                }
            }
        })
    },

    async findMaxOrderByBoard(boardId, tx = null) {
        const client = tx || prisma

        const result = await client.boardView.findFirst({
            where: {
                board_id: boardId,
                board: { deleted_at: null }
            },
            orderBy: { order: 'desc' },
            select: { order: true }
        })

        return result ? result.order + 1 : 0
    },

    async update(id, data, tx = null) {
        const client = tx || prisma

        return client.boardView.update({
            where: { id },
            data,
            include: {
                creator: {
                    select: { id: true, name: true }
                }
            }
        })
    },

    async delete(id, tx = null) {
        const client = tx || prisma

        return client.boardView.delete({
            where: { id }
        })
    },

    async decrementOrderAfter(boardId, fromOrder, tx = null) {
        const client = tx || prisma

        return client.boardView.updateMany({
            where: {
                board_id: boardId,
                order: { gt: fromOrder }
            },
            data: { order: { decrement: 1 } }
        })
    },

    async incrementOrderRange(boardId, fromOrder, toOrder, tx = null) {
        const client = tx || prisma

        return client.boardView.updateMany({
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

    async decrementOrderRange(boardId, fromOrder, toOrder, tx = null) {
        const client = tx || prisma

        return client.boardView.updateMany({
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

    async updateOrder(viewId, newOrder, tx = null) {
        const client = tx || prisma

        return client.boardView.update({
            where: { id: viewId },
            data: { order: newOrder }
        })
    },

    async countByBoard(boardId, tx = null) {
        const client = tx || prisma

        return client.boardView.count({
            where: {
                board_id: boardId,
                board: { deleted_at: null }
            }
        })
    },

}

module.exports = BoardViewRepository
