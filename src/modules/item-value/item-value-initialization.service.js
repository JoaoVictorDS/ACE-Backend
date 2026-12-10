const ColumnRepository = require('../column/column.repository')
const ItemValueRepository = require('./item-value.repository')
const { getColumnDefaultValue } = require('../column/column-type.registry')

const ItemValueInitializationService = {

    async initialize(boardId, itemId, context = {}, tx) {
        const columns = await ColumnRepository.findByBoardForInitialization(boardId, tx)

        const itemValues = columns.reduce((values, column) => {
            const defaultValue = getColumnDefaultValue(
                column.data_type,
                column.settings,
                context
            )

            if (defaultValue === null || defaultValue === undefined || (typeof defaultValue === 'string' && defaultValue.trim().length === 0)) {
                return values
            }

            values.push({
                item_id: itemId,
                column_id: column.id,
                value: defaultValue
            })

            return values
        }, [])

        if (itemValues.length === 0) {
            return []
        }

        await ItemValueRepository.createMany(itemValues, tx)

        return ItemValueRepository.findByItem(itemId, tx)
    }

}

module.exports = ItemValueInitializationService