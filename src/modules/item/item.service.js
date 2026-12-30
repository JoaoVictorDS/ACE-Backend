const ItemRepository = require('./item.repository')
const { NotFoundError, ValidationError } = require('../../shared/errors')
const { RESOURCE_TYPES, PERMISSION_LEVELS, ENTITY_TYPES } = require('../../shared/constants')
const { PermissionService } = require('../../shared/services')
const { TransactionManager } = require('../../shared/database')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')
const { EventPublisher } = require('../../shared/events')
const ItemCascadeService = require('./item-cascade.service')
const ItemValueInitializationService = require('../item-value/item-value-initialization.service')
const ColumnService = require('../column/column.service')

const ItemService = {

    async create({ user, sectionId, title }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.SECTION, sectionId, user, PERMISSION_LEVELS.EDIT)

        const result = await TransactionManager.run(async (tx) => {
            const order = await ItemRepository.findMaxOrder(sectionId, tx)

            const newItem = await ItemRepository.create(sectionId, title, order, tx)

            const itemValues = await ItemValueInitializationService.initialize(boardId, newItem.id, { createdAt: newItem.created_at }, tx)

            return { newItem, itemValues }
        })

        const { newItem, itemValues } = result

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            itemId: newItem.id,
            entityType: ENTITY_TYPES.ITEM,
            entityId: newItem.id,
            action: 'CREATE',
            resource: { workspaceId, boardId, sectionId: newItem.section_id, item: { id: newItem.id, title: newItem.title, item_values: itemValues, created_at: newItem.created_at } },
            changes: { before: null, after: newItem.title },
            snapshot: {
                before: null,
                after: {
                    id: newItem.id,
                    section_id: newItem.section_id,
                    title: newItem.title,
                    order: newItem.order,
                    created_at: newItem.created_at,
                    deleted_at: null
                }
            }
        })

        const visibleColumns = await ColumnService.getByBoard({ user, boardId })
        const visibleColumnIds = new Set(visibleColumns.map(column => column.id))

        return {
            ...newItem,
            item_values: itemValues.filter(value => visibleColumnIds.has(value.column_id))
        }
    },

    async getById({ user, itemId }) {
        await PermissionService.check(RESOURCE_TYPES.ITEM, itemId, user, PERMISSION_LEVELS.VIEW)

        const item = await ItemRepository.findById(itemId)
        if (!item) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.ITEM)

        return item
    },

    async update({ user, itemId, title }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.ITEM, itemId, user, PERMISSION_LEVELS.EDIT)

        const currentItem = await ItemRepository.findItemTitle(itemId)
        if (!currentItem) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.ITEM)

        const hasTitleChanged = title && title !== currentItem.title
        if (!hasTitleChanged) return currentItem

        const updatedItem = await ItemRepository.update(itemId, title)

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            itemId: updatedItem.id,
            entityType: ENTITY_TYPES.ITEM,
            entityId: updatedItem.id,
            action: 'UPDATE',
            resource: { workspaceId, boardId, sectionId: updatedItem.section_id, item: { id: updatedItem.id, title: updatedItem.title } },
            changes: {
                before: currentItem.title,
                after: updatedItem.title
            },
        })

        return updatedItem
    },

    async delete({ user, itemId }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.ITEM, itemId, user, PERMISSION_LEVELS.EDIT)

        const item = await ItemRepository.findByIdBasic(itemId)
        if (!item) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.ITEM)

        const { cascaded, deletedItem } = await TransactionManager.run(async (tx) => {
            const timestamp = new Date()

            const cascaded = await ItemCascadeService.cascadeDelete(itemId, timestamp, tx)

            const deletedItem = await ItemRepository.softDelete(itemId, tx)

            await ItemRepository.decrementOrderAfter(item.section_id, item.order, tx)

            return { cascaded, deletedItem }
        })

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            itemId: item.id,
            entityType: ENTITY_TYPES.ITEM,
            entityId: item.id,
            action: 'DELETE',
            resource: { workspaceId, boardId, sectionId: item.section_id, item: { id: item.id, title: item.title } },
            changes: { before: item.title, after: null },
            snapshot: {
                before: {
                    id: item.id,
                    section_id: item.section_id,
                    title: item.title,
                    order: item.order,
                    deleted_at: null
                },
                after: null,
                cascaded
            }
        })

        return deletedItem
    },

    async move({ user, itemId, newSectionId, newOrder }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.ITEM, itemId, user, PERMISSION_LEVELS.EDIT)

        const result = await TransactionManager.runWithRetry(async (tx) => {
            const currentItem = await ItemRepository.findByIdBasic(itemId, tx)
            if (!currentItem) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.ITEM)

            const oldSectionId = currentItem.section_id
            const oldOrder = currentItem.order
            const finalSectionId = newSectionId || oldSectionId
            const hasSectionChanged = newSectionId && newSectionId !== oldSectionId

            if (hasSectionChanged) {
                const { boardId: targetBoardId } = await PermissionService._resolveResourceContext(RESOURCE_TYPES.SECTION, newSectionId)
                const isDifferentBoard = targetBoardId !== boardId

                if (isDifferentBoard) throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('Não é permitido mover tarefas entre quadros diferentes.'))
            }

            const totalInTarget = await ItemRepository.countBySection(finalSectionId, tx)
            const maxAllowedOrder = (oldSectionId === finalSectionId) ? totalInTarget - 1 : totalInTarget
            const finalOrder = (newOrder === undefined || newOrder === null)
                ? maxAllowedOrder
                : Math.max(0, Math.min(newOrder, maxAllowedOrder))
            const isSameSection = oldSectionId === finalSectionId
            const isSamePostion = oldOrder === finalOrder

            if (isSameSection && isSamePostion) return {
                data: currentItem
            }
            if (isSameSection) {
                if (finalOrder < oldOrder) {
                    await ItemRepository.incrementOrderRange(oldSectionId, oldOrder, finalOrder, tx)
                } else if (finalOrder > oldOrder) {
                    await ItemRepository.decrementOrderRange(oldSectionId, oldOrder, finalOrder, tx)
                }
            } else {
                await ItemRepository.decrementOrderAfter(oldSectionId, oldOrder, tx)
                await ItemRepository.incrementOrderAfter(finalSectionId, finalOrder, tx)
            }

            const updated = await ItemRepository.updateSectionAndOrder(itemId, finalSectionId, finalOrder, tx)

            return {
                data: updated,
                changes: {
                    before: { section_id: oldSectionId, order: oldOrder },
                    after: { section_id: finalSectionId, order: finalOrder }
                }
            }
        })

        if (result.changes) {
            EventPublisher.publish({
                actor: user,
                workspaceId,
                boardId,
                itemId: result.data.id,
                entityType: ENTITY_TYPES.ITEM,
                entityId: result.data.id,
                action: 'MOVE',
                resource: { workspaceId, boardId, sectionId: result.data.section_id, item: { id: result.data.id, title: result.data.title } },
                changes: result.changes
            })
        }

        return result.data
    },

}

module.exports = ItemService