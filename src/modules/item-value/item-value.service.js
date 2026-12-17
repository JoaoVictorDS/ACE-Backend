const ColumnService = require('../column/column.service')
const ItemAssigneeService = require('../item/item-assignee.service')
const ItemValueRepository = require('./item-value.repository')
const ColumnRepository = require('../column/column.repository')
const ItemRepository = require('../item/item.repository')
const ItemValuePresenter = require('./item-value.presenter.js')
const { RESOURCE_TYPES, PERMISSION_LEVELS, ENTITY_TYPES } = require('../../shared/constants')
const { PermissionService } = require('../../shared/services')
const { NotFoundError } = require('../../shared/errors')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')
const { TransactionManager } = require('../../shared/database')
const { EventPublisher } = require('../../shared/events')
const { getDateAtTimeZone } = require('../column/column-type.registry')
const { isDeepStrictEqual } = require('node:util')
const { calculateDeadlineDates, countEligibleDeadlineDays } = require('../column/deadline.calculator')
const DeadlineNumberSyncService = require('./deadline-number-sync.service')

const ItemValueService = {

    async upsert({ user, itemId, columnId, value }) {
        const { workspaceId, boardId } = await PermissionService.check(RESOURCE_TYPES.ITEM, itemId, user, PERMISSION_LEVELS.EDIT)
        const sanitizedValue = await ColumnService.validateValue(user, boardId, columnId, value)

        const result = await TransactionManager.run(async (tx) => {
            const [currentItemValue, column] = await Promise.all([
                ItemValueRepository.findByItemAndColumn(itemId, columnId, tx),
                ColumnRepository.findByIdForValueValidation(columnId, tx)
            ])

            if (!column) {
                throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)
            }

            const oldValue = currentItemValue?.value ?? ''

            const valueToPersist = column.data_type === 'DEADLINE'
                ? {
                    start_date: sanitizedValue?.start_date ?? null,
                    due_date: sanitizedValue?.due_date ?? null,
                    started_at: currentItemValue?.value?.started_at ?? null,
                    completed_at: currentItemValue?.value?.completed_at ?? null
                }
                : sanitizedValue

            if (isDeepStrictEqual(oldValue, valueToPersist)) {
                return {
                    action: 'UNCHANGED',
                    record: currentItemValue,
                    currentItemValue,
                    oldValue,
                    value: valueToPersist,
                    column,
                    completionDateUpdates: [],
                    deadlineExecutionUpdates: [],
                    deadlineNumberUpdates: [],
                    numberValueUpdates: [],
                    deadlineCascadeUpdates: []
                }
            }

            const isDeleting = valueToPersist === ''
            const action = isDeleting
                ? 'DELETE'
                : (currentItemValue ? 'UPDATE' : 'CREATE')

            const isUserColumn = column.data_type === 'USER'

            let record = null

            if (isDeleting) {
                await ItemValueRepository.delete(itemId, columnId, tx)
            } else {
                record = await ItemValueRepository.upsertValue(itemId, columnId, valueToPersist, tx)
            }

            if (isUserColumn) {
                await ItemAssigneeService.sync(tx, {
                    itemId,
                    boardId,
                    columnId,
                    oldValue,
                    newValue: valueToPersist
                })
            }

            const completionDateUpdates = []
            const deadlineExecutionUpdates = []
            const deadlineNumberUpdates = []
            const numberValueUpdates = []
            const deadlineCascadeUpdates = []

            const enteredInProgressStatus = (column.data_type === 'STATUS' && oldValue !== 'IN_PROGRESS' && sanitizedValue === 'IN_PROGRESS')
            const enteredCompletedStatus = (column.data_type === 'STATUS' && oldValue !== 'COMPLETED' && sanitizedValue === 'COMPLETED')

            if (enteredCompletedStatus) {
                const dateColumns = await ColumnRepository.findActiveCompletionDateColumnsByStatusColumn(columnId, boardId, tx)

                const completionDate = getDateAtTimeZone(new Date())

                for (const dateColumn of dateColumns) {
                    const currentDateValue = await ItemValueRepository.findByItemAndColumn(itemId, dateColumn.id, tx)

                    const previousDateValue = currentDateValue?.value ?? ''

                    if (previousDateValue === completionDate) {
                        continue
                    }

                    const dateRecord = await ItemValueRepository.upsertValue(itemId, dateColumn.id, completionDate, tx)

                    completionDateUpdates.push({
                        column: dateColumn,
                        record: dateRecord,
                        oldValue: previousDateValue,
                        action: currentDateValue ? 'UPDATE' : 'CREATE'
                    })
                }
            }

            if (enteredInProgressStatus || enteredCompletedStatus) {
                const deadlineColumns = await ColumnRepository.findActiveDeadlineColumnsByStatusColumn(columnId, boardId, tx)

                if (deadlineColumns.length > 0) {
                    const itemValues = await ItemValueRepository.findByItem(itemId, tx)

                    const itemValuesByColumnId = new Map(itemValues.map(itemValue => [itemValue.column_id, itemValue]))
                    const executionTimestamp = new Date().toISOString()

                    for (const deadlineColumn of deadlineColumns) {
                        const currentDeadlineValue = itemValuesByColumnId.get(deadlineColumn.id)
                        const rawPreviousValue = currentDeadlineValue?.value

                        const previousDeadlineValue = (rawPreviousValue && typeof rawPreviousValue === 'object' && !Array.isArray(rawPreviousValue))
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

                        const deadlineRecord = await ItemValueRepository.upsertValue(itemId, deadlineColumn.id, nextDeadlineValue, tx)

                        deadlineExecutionUpdates.push({
                            column: deadlineColumn,
                            record: deadlineRecord,
                            oldValue: rawPreviousValue ?? null,
                            action: currentDeadlineValue ? 'UPDATE' : 'CREATE'
                        })
                    }
                }
            }

            if (column.data_type === 'NUMBER') {
                const updates = await DeadlineNumberSyncService.syncFromNumber({ boardId, itemId, numberColumnId: columnId, duration: sanitizedValue, tx })

                deadlineNumberUpdates.push(...updates)
            }

            if (column.data_type === 'DEADLINE') {
                const deadlineSettings = column.settings?.deadline
                const numberColumnId = deadlineSettings?.number_column_id

                if (numberColumnId) {
                    const numberColumn = await ColumnRepository.findByIdForValueValidation(numberColumnId, tx)

                    if (!numberColumn) {
                        throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)
                    }

                    const countedDays = countEligibleDeadlineDays({
                        startDate: valueToPersist.start_date,
                        dueDate: valueToPersist.due_date,
                        countWeekends: deadlineSettings.count_weekends,
                        holidaySources: deadlineSettings.holiday_sources ?? [],
                        columnName: column.name
                    })

                    const nextNumberValue = countedDays === null
                        ? ''
                        : String(countedDays)

                    const currentNumberValue = await ItemValueRepository.findByItemAndColumn(itemId, numberColumnId, tx)
                    const oldNumberValue = currentNumberValue?.value ?? ''

                    if (!isDeepStrictEqual(oldNumberValue, nextNumberValue)) {
                        let numberRecord = null
                        let numberAction

                        if (nextNumberValue === '') {
                            await ItemValueRepository.delete(itemId, numberColumnId, tx)
                            numberAction = 'DELETE'
                        } else {
                            numberRecord = await ItemValueRepository.upsertValue(itemId, numberColumnId, nextNumberValue, tx)
                            numberAction = currentNumberValue ? 'UPDATE' : 'CREATE'
                        }

                        numberValueUpdates.push({
                            column: numberColumn,
                            record: numberRecord,
                            currentItemValue: currentNumberValue,
                            oldValue: oldNumberValue,
                            value: nextNumberValue === '' ? null : nextNumberValue,
                            action: numberAction
                        })

                        const linkedDeadlineColumns = await ColumnRepository.findActiveDeadlineColumnsByNumberColumn(numberColumnId, boardId, tx)

                        if (linkedDeadlineColumns.length > 0) {
                            const itemValues = await ItemValueRepository.findByItem(itemId, tx)
                            const itemValuesByColumnId = new Map(itemValues.map(itemValue => [itemValue.column_id, itemValue]))
                            const today = getDateAtTimeZone(new Date())

                            for (const deadlineColumn of linkedDeadlineColumns) {
                                if (deadlineColumn.id === columnId) {
                                    continue
                                }

                                const linkedSettings = deadlineColumn.settings?.deadline

                                if (!linkedSettings) {
                                    continue
                                }

                                const currentDeadlineValue = itemValuesByColumnId.get(deadlineColumn.id)
                                const rawPreviousValue = currentDeadlineValue?.value

                                const previousDeadlineValue = (rawPreviousValue && typeof rawPreviousValue === 'object' && !Array.isArray(rawPreviousValue))
                                    ? rawPreviousValue
                                    : {}

                                const calculatedDates = calculateDeadlineDates({
                                    duration: nextNumberValue,
                                    startDate: previousDeadlineValue.start_date ?? null,
                                    today,
                                    includeStartDate: linkedSettings.include_start_date,
                                    countWeekends: linkedSettings.count_weekends,
                                    holidaySources: linkedSettings.holiday_sources ?? [],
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

                                deadlineCascadeUpdates.push({
                                    column: deadlineColumn,
                                    record: deadlineRecord,
                                    oldValue: rawPreviousValue ?? null,
                                    action: currentDeadlineValue ? 'UPDATE' : 'CREATE'
                                })
                            }
                        }
                    }
                }
            }

            return {
                action,
                record,
                currentItemValue,
                oldValue,
                value: valueToPersist,
                column,
                completionDateUpdates,
                deadlineExecutionUpdates,
                deadlineNumberUpdates,
                numberValueUpdates,
                deadlineCascadeUpdates
            }
        })

        if (result.action === 'UNCHANGED') {
            return {
                action: result.action,
                data: ItemValuePresenter.format({
                    id: result.record?.id,
                    item_id: itemId,
                    column_id: columnId,
                    value: result.value,
                    created_at: result.record?.created_at,
                    updated_at: result.record?.updated_at
                })
            }
        }

        const { title } = await ItemRepository.findItemTitle(itemId)
        const entityId = result.record?.id ?? result.currentItemValue?.id

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            itemId,
            entityType: ENTITY_TYPES.ITEM_VALUE,
            entityId,
            action: result.action,
            resource: {
                workspaceId,
                boardId,
                item: { id: itemId, title },
                column: {
                    id: columnId,
                    name: result.column.name,
                    dataType: result.column.data_type
                }
            },
            changes: {
                before: result.oldValue || null,
                after: result.value || null
            }
        })

        for (const update of [
            ...result.completionDateUpdates,
            ...result.deadlineExecutionUpdates,
            ...result.deadlineNumberUpdates,
            ...result.numberValueUpdates,
            ...result.deadlineCascadeUpdates
        ]) {
            EventPublisher.publish({
                actor: user,
                workspaceId,
                boardId,
                itemId,
                entityType: ENTITY_TYPES.ITEM_VALUE,
                entityId: update.record?.id ?? update.currentItemValue?.id,
                action: update.action,
                resource: {
                    workspaceId,
                    boardId,
                    item: { id: itemId, title },
                    column: {
                        id: update.column.id,
                        name: update.column.name,
                        dataType: update.column.data_type
                    }
                },
                changes: {
                    before: update.oldValue || null,
                    after: update.record?.value ?? update.value ?? null
                }
            })
        }

        return {
            action: result.action,
            data: ItemValuePresenter.format({
                id: entityId,
                item_id: itemId,
                column_id: columnId,
                value: result.value,
                created_at: result.record?.created_at ?? result.currentItemValue?.created_at,
                updated_at: result.record?.updated_at ?? result.currentItemValue?.updated_at
            })
        }
    },

}

module.exports = ItemValueService