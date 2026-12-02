
const BoardViewRepository = require('./board-view.repository')
const BoardViewFilterValidator = require('./board-view.filter-validator')
const { NotFoundError, ConflictError, ValidationError } = require('../../shared/errors')
const { RESOURCE_TYPES, PERMISSION_LEVELS, ENTITY_TYPES } = require('../../shared/constants')
const { PermissionService } = require('../../shared/services')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')
const { EventPublisher } = require('../../shared/events')
const { TransactionManager } = require('../../shared/database')

const BoardViewService = {

    async create({ user, boardId, name, filters }) {
        const { workspaceId } = await PermissionService.check(RESOURCE_TYPES.BOARD, boardId, user, PERMISSION_LEVELS.EDIT)

        const normalizedName = _normalizeName(name)

        const existingView = await BoardViewRepository.findByBoardAndName(boardId, normalizedName)

        if (existingView) {
            throw new ConflictError(ERROR_CATALOG.CONFLICT.ALREADY_EXISTS('Nome da visualização'))
        }

        const normalizedFilters = await BoardViewFilterValidator.validate(boardId, filters)

        const nextOrder = await BoardViewRepository.findMaxOrderByBoard(boardId)

        let newView

        try {
            newView = await BoardViewRepository.create(boardId, normalizedName, user.id, normalizedFilters, nextOrder)
        } catch (error) {
            if (error.code === 'P2002') {
                throw new ConflictError(ERROR_CATALOG.CONFLICT.ALREADY_EXISTS('Nome da visualização'))
            }

            throw error
        }

        const { creator, ...viewData } = newView

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'CREATE',
            entityType: ENTITY_TYPES.BOARD_VIEW,
            entityId: newView.id,
            resource: {
                workspaceId,
                boardId,
                boardView: { ...viewData }
            },
            changes: { before: null, after: newView.name },
            snapshot: {
                before: null,
                after: { ...viewData }
            }
        })

        return newView
    },

    async getByBoard({ user, boardId }) {
        await PermissionService.check(RESOURCE_TYPES.BOARD, boardId, user, PERMISSION_LEVELS.VIEW)

        return await BoardViewRepository.findByBoard(boardId)
    },

    async update({ user, viewId, data }) {
        const { boardId, workspaceId, currentView } = await _getViewContext(user, viewId)

        const updateData = {}
        const fields = []

        if (data.name !== undefined) {
            const normalizedName = _normalizeName(data.name)

            if (normalizedName !== currentView.name) {
                const existingView = await BoardViewRepository.findByBoardAndName(boardId, normalizedName)

                if (existingView && existingView.id !== viewId) {
                    throw new ConflictError(ERROR_CATALOG.CONFLICT.ALREADY_EXISTS('Nome da visualização'))
                }

                updateData.name = normalizedName

                fields.push({
                    field: 'name',
                    label: 'nome',
                    before: currentView.name,
                    after: normalizedName
                })
            }
        }

        if (data.filters !== undefined) {
            const normalizedFilters = await BoardViewFilterValidator.validate(boardId, data.filters)

            const hasFilterChanges = JSON.stringify(currentView.filters) !== JSON.stringify(normalizedFilters)

            if (hasFilterChanges) {
                updateData.filters = normalizedFilters

                fields.push({
                    field: 'filters',
                    label: 'filtros',
                    before: currentView.filters,
                    after: normalizedFilters
                })
            }
        }

        if (fields.length === 0) return currentView

        let updatedView

        try {
            updatedView = await BoardViewRepository.update(viewId, updateData)
        } catch (error) {
            if (error.code === 'P2002') {
                throw new ConflictError(ERROR_CATALOG.CONFLICT.ALREADY_EXISTS('Nome da visualização'))
            }

            throw error
        }

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'UPDATE',
            entityType: ENTITY_TYPES.BOARD_VIEW,
            entityId: viewId,
            resource: {
                workspaceId,
                boardId,
                boardView: { id: updatedView.id, name: updatedView.name }
            },
            changes: { fields },
            snapshot: {
                before: {
                    id: currentView.id,
                    board_id: currentView.board_id,
                    name: currentView.name,
                    order: currentView.order,
                    filters: currentView.filters,
                    creator_id: currentView.creator_id
                },
                after: {
                    id: updatedView.id,
                    board_id: updatedView.board_id,
                    name: updatedView.name,
                    order: updatedView.order,
                    filters: updatedView.filters,
                    creator_id: updatedView.creator_id
                }
            }
        })

        return updatedView
    },

    async delete({ user, viewId }) {
        const { boardId, workspaceId, currentView } = await _getViewContext(user, viewId)

        const deletedView = await TransactionManager.run(async (tx) => {
            const deleted = await BoardViewRepository.delete(viewId, tx)

            await BoardViewRepository.decrementOrderAfter(boardId, currentView.order, tx)

            return deleted
        })

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'DELETE',
            entityType: ENTITY_TYPES.BOARD_VIEW,
            entityId: viewId,
            resource: {
                workspaceId,
                boardId,
                boardView: { id: currentView.id, name: currentView.name }
            },
            changes: {
                before: currentView.name,
                after: null
            },
            snapshot: {
                before: {
                    id: currentView.id,
                    board_id: currentView.board_id,
                    name: currentView.name,
                    order: currentView.order,
                    filters: currentView.filters,
                    creator_id: currentView.creator_id
                },
                after: null
            }
        })

        return deletedView
    },

    async move({ user, viewId, newOrder }) {
        const { boardId, workspaceId, currentView } = await _getViewContext(user, viewId)

        const oldOrder = currentView.order
        const totalViews = await BoardViewRepository.countByBoard(boardId)
        const finalOrder = Math.max(0, Math.min(newOrder, totalViews - 1))

        if (oldOrder === finalOrder) {
            return currentView
        }

        const result = await TransactionManager.run(async (tx) => {
            if (finalOrder > oldOrder) {
                await BoardViewRepository.decrementOrderRange(boardId, oldOrder, finalOrder, tx)
            } else {
                await BoardViewRepository.incrementOrderRange(boardId, oldOrder, finalOrder, tx)
            }

            return await BoardViewRepository.updateOrder(viewId, finalOrder, tx)
        })

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            entityType: ENTITY_TYPES.BOARD_VIEW,
            entityId: result.id,
            action: 'MOVE',
            resource: {
                workspaceId,
                boardId,
                boardView: { id: result.id, name: result.name }
            },
            changes: { before: oldOrder, after: result.order }
        })

        return result
    },

}

const _getViewContext = async (user, viewId) => {
    const context = await BoardViewRepository.findPermissionContext(viewId)
    if (!context) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.BOARD_VIEW)

    const boardId = context.board_id

    const { workspaceId } = await PermissionService.check(RESOURCE_TYPES.BOARD, boardId, user, PERMISSION_LEVELS.EDIT)

    const currentView = await BoardViewRepository.findById(viewId)
    if (!currentView) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.BOARD_VIEW)

    return { boardId, workspaceId, currentView }
}

const _normalizeName = (name) => {
    if (typeof name !== 'string' || !name.trim()) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.REQUIRED_FIELD('nome'))
    }

    return name.trim()
}

module.exports = BoardViewService
