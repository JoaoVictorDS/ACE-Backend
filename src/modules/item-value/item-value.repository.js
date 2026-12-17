const prisma = require('../../config/prisma')

const ItemValueRepository = {

    async createMany(data, tx = null) {
        const client = tx || prisma

        return client.itemValue.createMany({ data })
    },

    async findByItem(itemId, tx = null) {
        const client = tx || prisma

        return client.itemValue.findMany({
            where: { item_id: itemId },
            orderBy: { column_id: 'asc' }
        })
    },

    async findByItemAndColumn(itemId, columnId, tx = null) {
        const client = tx || prisma

        return client.itemValue.findUnique({
            where: { item_id_column_id: { item_id: itemId, column_id: columnId } }
        })
    },

    async delete(itemId, columnId, tx = null) {
        const client = tx || prisma

        return client.itemValue.deleteMany({
            where: { item_id: itemId, column_id: columnId }
        })
    },

    async upsertValue(itemId, columnId, value, tx = null) {
        const client = tx || prisma

        return client.itemValue.upsert({
            where: { item_id_column_id: { item_id: itemId, column_id: columnId } },
            update: { value },
            create: { item_id: itemId, column_id: columnId, value }
        })
    },

    async countItemValuesByColumn(columnId, tx = null) {
        const client = tx || prisma

        return client.itemValue.count({
            where: {
                column_id: columnId,
                item: { deleted_at: null }
            }
        })
    },

    async deleteItemValuesByColumn(columnId, tx = null) {
        const client = tx || prisma

        return client.itemValue.deleteMany({
            where: { column_id: columnId }
        })
    },

}

module.exports = ItemValueRepository