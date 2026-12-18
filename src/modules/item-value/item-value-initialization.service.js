
const ColumnRepository = require('../column/column.repository')
const ItemValueRepository = require('./item-value.repository')
const ItemAssigneeService = require('../item/item-assignee.service')
const DeadlineNumberSyncService = require('./deadline-number-sync.service')
const StatusValueSyncService = require('./status-value-sync.service')
const { getColumnDefaultValue } = require('../column/column-type.registry')

const ItemValueInitializationService = {

    async initialize(boardId, itemId, context = {}, tx) {
        const columns = await ColumnRepository.findByBoardForInitialization(boardId, tx)

        const itemValues = columns.reduce((values, column) => {
            const defaultValue = getColumnDefaultValue(column.data_type, column.settings, context)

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

        const initialValuesByColumnId = new Map(itemValues.map(itemValue => [itemValue.column_id, itemValue]))

        for (const column of columns) {
            if (column.data_type !== 'USER') {
                continue
            }

            const initialUserValue = initialValuesByColumnId.get(column.id)

            if (!initialUserValue) {
                continue
            }

            await ItemAssigneeService.sync(tx, {
                itemId,
                columnId: column.id,
                oldValue: '',
                newValue: initialUserValue.value
            })
        }

        for (const column of columns) {
            if (column.data_type !== 'NUMBER') {
                continue
            }

            const initialNumberValue = initialValuesByColumnId.get(column.id)

            if (!initialNumberValue) {
                continue
            }

            await DeadlineNumberSyncService.syncFromNumber({
                boardId,
                itemId,
                numberColumnId: column.id,
                duration: initialNumberValue.value,
                tx
            })
        }

        for (const column of columns) {
            if (column.data_type !== 'STATUS') {
                continue
            }

            const initialStatus = initialValuesByColumnId.get(column.id)

            if (!initialStatus) {
                continue
            }

            await StatusValueSyncService.syncFromStatus({
                boardId,
                itemId,
                statusColumnId: column.id,
                status: initialStatus.value,
                previousStatus: '',
                tx
            })
        }

        return ItemValueRepository.findByItem(itemId, tx)
    }

}

module.exports = ItemValueInitializationService
