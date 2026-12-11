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

            if (oldValue === sanitizedValue) {
                return {
                    action: 'UNCHANGED',
                    record: currentItemValue,
                    currentItemValue,
                    oldValue,
                    column,
                    completionDateUpdates: []
                }
            }

            const isDeleting = sanitizedValue === ''
            const action = isDeleting
                ? 'DELETE'
                : (currentItemValue ? 'UPDATE' : 'CREATE')

            const isUserColumn = column.data_type === 'USER'

            let record = null

            if (isDeleting) {
                await ItemValueRepository.delete(itemId, columnId, tx)
            } else {
                record = await ItemValueRepository.upsertValue(itemId, columnId, sanitizedValue, tx)
            }

            if (isUserColumn) {
                await ItemAssigneeService.sync(tx, {
                    itemId,
                    boardId,
                    columnId,
                    oldValue,
                    newValue: sanitizedValue
                })
            }

            const completionDateUpdates = []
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

            return {
                action,
                record,
                currentItemValue,
                oldValue,
                column,
                completionDateUpdates
            }
        })

        if (result.action === 'UNCHANGED') {
            return {
                action: result.action,
                data: ItemValuePresenter.format({
                    id: result.record?.id,
                    item_id: itemId,
                    column_id: columnId,
                    value: sanitizedValue,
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
                after: sanitizedValue || null
            }
        })

        for (const update of result.completionDateUpdates) {
            EventPublisher.publish({
                actor: user,
                workspaceId,
                boardId,
                itemId,
                entityType: ENTITY_TYPES.ITEM_VALUE,
                entityId: update.record.id,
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
                    after: update.record.value || null
                }
            })
        }

        return {
            action: result.action,
            data: ItemValuePresenter.format({
                id: entityId,
                item_id: itemId,
                column_id: columnId,
                value: sanitizedValue,
                created_at: result.record?.created_at ?? result.currentItemValue?.created_at,
                updated_at: result.record?.updated_at ?? result.currentItemValue?.updated_at
            })
        }
    },

}

module.exports = ItemValueService