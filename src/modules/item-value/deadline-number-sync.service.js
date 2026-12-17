
const { isDeepStrictEqual } = require('node:util')
const ColumnRepository = require('../column/column.repository')
const ItemValueRepository = require('./item-value.repository')
const { getDateAtTimeZone } = require('../column/column-type.registry')
const { calculateDeadlineDates } = require('../column/deadline.calculator')

const DeadlineNumberSyncService = {

    async syncFromNumber({ boardId, itemId, numberColumnId, duration, tx }) {
        const deadlineColumns = await ColumnRepository.findActiveDeadlineColumnsByNumberColumn(numberColumnId, boardId, tx)

        if (deadlineColumns.length === 0) {
            return []
        }

        const itemValues = await ItemValueRepository.findByItem(itemId, tx)
        const itemValuesByColumnId = new Map(itemValues.map(itemValue => [itemValue.column_id, itemValue]))

        const today = getDateAtTimeZone(new Date())
        const updates = []

        for (const deadlineColumn of deadlineColumns) {
            const deadlineSettings = deadlineColumn.settings?.deadline

            if (!deadlineSettings) {
                continue
            }

            const currentDeadlineValue = itemValuesByColumnId.get(deadlineColumn.id)
            const rawPreviousValue = currentDeadlineValue?.value
            const previousDeadlineValue = (rawPreviousValue && typeof rawPreviousValue === 'object' && !Array.isArray(rawPreviousValue))
                ? rawPreviousValue
                : {}

            const calculatedDates = calculateDeadlineDates({
                duration,
                startDate: previousDeadlineValue.start_date ?? null,
                today,
                includeStartDate: deadlineSettings.include_start_date,
                countWeekends: deadlineSettings.count_weekends,
                holidaySources: deadlineSettings.holiday_sources ?? [],
                columnName: deadlineColumn.name
            })

            const nextDeadlineValue = {
                start_date: calculatedDates.start_date,
                due_date: calculatedDates.due_date,
                started_at: previousDeadlineValue.started_at ?? null,
                completed_at: previousDeadlineValue.completed_at ?? null
            }

            const hasDeadlineValue = Object.values(nextDeadlineValue).some(currentValue => currentValue !== null && currentValue !== undefined)

            if (!currentDeadlineValue && !hasDeadlineValue) {
                continue
            }

            if (isDeepStrictEqual(rawPreviousValue ?? null, nextDeadlineValue)) {
                continue
            }

            const deadlineRecord = await ItemValueRepository.upsertValue(itemId, deadlineColumn.id, nextDeadlineValue, tx)

            updates.push({
                column: deadlineColumn,
                record: deadlineRecord,
                oldValue: rawPreviousValue ?? null,
                action: currentDeadlineValue ? 'UPDATE' : 'CREATE'
            })
        }

        return updates
    }

}

module.exports = DeadlineNumberSyncService
