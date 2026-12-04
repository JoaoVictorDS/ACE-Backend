const ColumnRepository = require('../column/column.repository')
const ItemValueRepository = require('./item-value.repository')

const ItemValueInitializationService = {

    async initialize(boardId, itemId, tx) {
        const columns = await ColumnRepository.findByBoardForInitialization(boardId, tx)

        const itemValues = columns.reduce((values, column) => {
            const defaultValue = _getDefaultValue(column)

            if (defaultValue === null || defaultValue.trim().length === 0) {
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

const _getDefaultValue = (column) => {
    if (column.data_type === 'TEXT') {
        return column.settings?.text?.default_value ?? null
    }

    if (column.data_type === 'LONG_TEXT') {
        return column.settings?.long_text?.default_value ?? null
    }

    return null
}

module.exports = ItemValueInitializationService