
const ColumnRepository = require('../column/column.repository')
const ItemValueRepository = require('./item-value.repository')
const { getDateAtTimeZone } = require('../column/column-type.registry')
const { isDeepStrictEqual } = require('node:util')

const StatusValueSyncService = {
    async syncFromStatus({ boardId, itemId, statusColumnId, status, previousStatus = '', tx }) {
        const enteredInProgressStatus = previousStatus !== 'IN_PROGRESS' && status === 'IN_PROGRESS'
        const enteredCompletedStatus = previousStatus !== 'COMPLETED' && status === 'COMPLETED'

        const completionDateUpdates = []
        const deadlineExecutionUpdates = []

        if (!enteredInProgressStatus && !enteredCompletedStatus) {
            return {
                completionDateUpdates,
                deadlineExecutionUpdates
            }
        }

        if (enteredCompletedStatus) {
            const dateColumns = await ColumnRepository.findActiveCompletionDateColumnsByStatusColumn(statusColumnId, boardId, tx)
            const completionDate = getDateAtTimeZone(new Date())

            for (const dateColumn of dateColumns) {
                const currentDateValue = await ItemValueRepository.findByItemAndColumn(itemId, dateColumn.id, tx)
                const previousDateValue = currentDateValue?.value ?? ''

                if (previousDateValue === completionDate) continue

                const dateRecord = await ItemValueRepository.upsertValue(itemId, dateColumn.id, completionDate, tx)

                completionDateUpdates.push({
                    column: dateColumn,
                    record: dateRecord,
                    oldValue: previousDateValue,
                    action: currentDateValue ? 'UPDATE' : 'CREATE'
                })
            }
        }

        const deadlineColumns = await ColumnRepository.findActiveDeadlineColumnsByStatusColumn(statusColumnId, boardId, tx)

        if (deadlineColumns.length > 0) {
            const itemValues = await ItemValueRepository.findByItem(itemId, tx)

            const itemValuesByColumnId = new Map(itemValues.map(itemValue => [
                itemValue.column_id,
                itemValue
            ]))

            const executionTimestamp = new Date().toISOString()

            for (const deadlineColumn of deadlineColumns) {
                const currentDeadlineValue = itemValuesByColumnId.get(deadlineColumn.id)

                const rawPreviousValue = currentDeadlineValue?.value

                const previousDeadlineValue = rawPreviousValue && typeof rawPreviousValue === 'object' && !Array.isArray(rawPreviousValue)
                    ? rawPreviousValue
                    : {}

                const nextDeadlineValue = {
                    start_date: previousDeadlineValue.start_date ?? null,
                    due_date: previousDeadlineValue.due_date ?? null,
                    started_at: previousDeadlineValue.started_at ?? null,
                    completed_at: previousDeadlineValue.completed_at ?? null
                }

                if (enteredInProgressStatus) {
                    nextDeadlineValue.started_at = executionTimestamp
                    nextDeadlineValue.completed_at = null
                }

                if (enteredCompletedStatus) {
                    nextDeadlineValue.completed_at = executionTimestamp
                }

                if (isDeepStrictEqual(rawPreviousValue ?? null, nextDeadlineValue)) {
                    continue
                }

                const deadlineRecord = await ItemValueRepository.upsertValue(itemId, deadlineColumn.id, nextDeadlineValue, tx)

                deadlineExecutionUpdates.push({
                    column: deadlineColumn,
                    record: deadlineRecord,
                    oldValue: rawPreviousValue ?? null,
                    action: currentDeadlineValue ? 'UPDATE' : 'CREATE'
                })
            }
        }

        return {
            completionDateUpdates,
            deadlineExecutionUpdates
        }
    }
}

module.exports = StatusValueSyncService
