const ColumnRepository = require('./column.repository')
const ItemAssigneeRepository = require('../item/item-assignee.repository')
const ItemValueRepository = require('../item-value/item-value.repository')
const BoardMemberRepository = require('../board-member/board-member.repository')
const ColumnValueValidator = require('./column.value-validator')
const { NotFoundError, AuthorizationError, ConflictError, ValidationError } = require('../../shared/errors')
const { RESOURCE_TYPES, PERMISSION_LEVELS, ENTITY_TYPES } = require('../../shared/constants')
const { PermissionService } = require('../../shared/services')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')
const { EventPublisher } = require('../../shared/events')
const { TransactionManager } = require('../../shared/database')
const ColumnRestrictionMapper = require('./column-restriction.mapper')
const { isDeepStrictEqual } = require('node:util')
const { Prisma } = require('@prisma/client')
const { getColumnSettingsValidationIssue } = require('./column-type.registry')

const ColumnService = {

    async validateValue(user, boardId, columnId, value) {
        const [membership, column] = await Promise.all([
            BoardMemberRepository.findMembership(user.id, boardId),
            ColumnRepository.findById(columnId)
        ])
        if (!column || column.board_id !== boardId) {
            throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)
        }

        const isSystemAdmin = user.role === 'ADMIN'
        if (!isSystemAdmin && !membership) throw new AuthorizationError(ERROR_CATALOG.AUTHORIZATION.NOT_MEMBER('BOARD'))

        const userBoardRole = membership?.role
        const isPrivilegedMember = isSystemAdmin || PermissionService.isPrivileged(userBoardRole)

        if (!isPrivilegedMember) {
            const restriction = column.restrictions.find(
                r => r.user_id === user.id || r.board_role === userBoardRole
            )

            if (restriction) {
                if (restriction.can_view === false) {
                    throw new AuthorizationError(ERROR_CATALOG.AUTHORIZATION.FORBIDDEN_ACTION('sequer visualizar', 'COLUMN'))
                }
                if (restriction.can_edit === false) {
                    throw new AuthorizationError(ERROR_CATALOG.AUTHORIZATION.FORBIDDEN_ACTION('editar', 'COLUMN'))
                }
            }
        }

        return await ColumnValueValidator.validate(column, value)
    },

    async create({ user, boardId, name, dataType, options, formulaExpression, settings }) {
        const { workspaceId } = await PermissionService.check(RESOURCE_TYPES.BOARD, boardId, user, PERMISSION_LEVELS.ADMIN)

        _validateColumnSettings({ dataType, settings, options })
        await _validateUserDefaultValueAssociation({ boardId, dataType, settings, columnName: name })
        await _validateDateStatusAssociation({ boardId, dataType, settings })
        await _validateDeadlineAssociations({ boardId, dataType, settings })

        const nextOrder = await ColumnRepository.findMaxOrder(boardId)

        const newColumn = await ColumnRepository.create({
            board_id: boardId,
            name,
            data_type: dataType,
            formula_expression: dataType === 'FORMULA' ? formulaExpression : null,
            options: dataType === 'SELECT' ? options : null,
            settings: settings ?? Prisma.DbNull,
            order: nextOrder,
        })

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'CREATE',
            entityType: ENTITY_TYPES.COLUMN,
            entityId: newColumn.id,
            resource: {
                workspaceId,
                boardId,
                column: { ...newColumn }
            },
            changes: { before: null, after: newColumn.name },
            snapshot: {
                before: null,
                after: { ...newColumn }
            }
        })

        return newColumn
    },

    async getByBoard({ user, boardId }) {
        const { role } = await PermissionService.check(RESOURCE_TYPES.BOARD, boardId, user, PERMISSION_LEVELS.VIEW)

        const columns = await ColumnRepository.findByBoard(boardId)

        const isSystemAdmin = user.role === 'ADMIN'
        const isPrivilegedMember = isSystemAdmin || PermissionService.isPrivileged(role)

        return columns.filter(col => {
            if (isPrivilegedMember) return true

            const restriction = col.restrictions.find(
                r => r.user_id === user.id || r.board_role === role
            )

            return !(restriction && restriction.can_view === false)
        })
    },

    async update({ user, columnId, data }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.COLUMN, columnId, user, PERMISSION_LEVELS.ADMIN)

        const result = await TransactionManager.run(async (tx) => {
            const currentColumn = await ColumnRepository.findByIdBasic(columnId, tx)
            if (!currentColumn) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)

            const updateData = { ...data }

            const effectiveDataType = updateData.data_type ?? currentColumn.data_type
            const hasDataTypeChanged = effectiveDataType !== currentColumn.data_type

            const effectiveOptions = effectiveDataType === 'SELECT'
                ? data.options !== undefined
                    ? data.options
                    : currentColumn.options
                : null

            const effectiveFormulaExpression = effectiveDataType === 'FORMULA'
                ? data.formula_expression !== undefined
                    ? data.formula_expression
                    : currentColumn.formula_expression
                : null

            const effectiveSettings = hasDataTypeChanged
                ? data.settings ?? null
                : data.settings !== undefined
                    ? data.settings
                    : currentColumn.settings

            if (effectiveDataType === 'SELECT' && (!Array.isArray(effectiveOptions) || effectiveOptions.length === 0)) {
                throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('O tipo SELECT exige pelo menos uma opção válida.'))
            }

            if (effectiveDataType === 'FORMULA' && (typeof effectiveFormulaExpression !== 'string' || effectiveFormulaExpression.trim().length === 0)) {
                throw new ValidationError(
                    ERROR_CATALOG.VALIDATION.INVALID_ACTION('O tipo FORMULA exige uma expressão válida.')
                )
            }

            if (effectiveDataType === 'STATUS') {
                if (data.options !== undefined) {
                    throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('O tipo STATUS não aceita opções personalizadas.'))
                }

                if (data.formula_expression !== undefined) {
                    throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('O tipo STATUS não aceita expressão de fórmula.'))
                }
            }

            if (effectiveDataType !== 'SELECT') {
                updateData.options = null
            }

            if (effectiveDataType !== 'FORMULA') {
                updateData.formula_expression = null
            }

            _validateColumnSettings({ dataType: effectiveDataType, settings: effectiveSettings, options: effectiveOptions })
            await _validateUserDefaultValueAssociation({ boardId, dataType: effectiveDataType, settings: effectiveSettings, columnName: updateData.name ?? currentColumn.name })
            await _validateDateStatusAssociation({ boardId, dataType: effectiveDataType, settings: effectiveSettings, columnId, tx })
            await _validateDeadlineAssociations({ boardId, dataType: effectiveDataType, settings: effectiveSettings, columnId, tx })

            if (currentColumn.data_type === 'STATUS' && effectiveDataType !== 'STATUS') {
                await _validateStatusColumnReferences({ columnId, tx })
            }

            if (currentColumn.data_type === 'NUMBER' && (effectiveDataType !== 'NUMBER' || effectiveSettings?.number?.format !== 'INTEGER')) {
                await _validateNumberColumnReferences({ columnId, tx })
            }

            if (hasDataTypeChanged || data.settings !== undefined) {
                updateData.settings = effectiveSettings
            }

            const hasChanges = Object.keys(updateData).some(key => updateData[key] !== undefined && !isDeepStrictEqual(updateData[key], currentColumn[key]))

            if (!hasChanges) {
                return {
                    updatedColumn: currentColumn,
                    fields: null
                }
            }

            const FIELD_LABELS = {
                name: 'nome',
                data_type: 'tipo de dados',
                options: 'opções',
                formula_expression: 'expressão da fórmula',
                settings: 'configurações',
            }

            const fields = Object.keys(FIELD_LABELS)
                .filter(key => updateData[key] !== undefined && !isDeepStrictEqual(updateData[key], currentColumn[key]))
                .map(field => ({
                    field,
                    label: FIELD_LABELS[field],
                    before: currentColumn[field],
                    after: updateData[field]
                }))

            if (hasDataTypeChanged) {
                await ItemValueRepository.deleteItemValuesByColumn(columnId, tx)

                if (currentColumn.data_type === 'USER') {
                    await ItemAssigneeRepository.deleteItemAssignees(columnId, tx)
                }
            }

            const persistenceData = {
                ...updateData,
                ...(updateData.settings === null
                    ? { settings: Prisma.DbNull }
                    : {}
                )
            }

            const updatedColumn = await ColumnRepository.update(columnId, persistenceData, tx)

            return {
                updatedColumn,
                fields
            }
        })

        if (result.fields) {
            EventPublisher.publish({
                actor: user,
                workspaceId,
                boardId,
                action: 'UPDATE',
                entityType: ENTITY_TYPES.COLUMN,
                entityId: columnId,
                resource: {
                    workspaceId,
                    boardId,
                    column: {
                        id: result.updatedColumn.id,
                        name: result.updatedColumn.name
                    }
                },
                changes: { fields: result.fields }
            })
        }

        return result.updatedColumn
    },

    async delete({ user, columnId, force = false }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.COLUMN, columnId, user, PERMISSION_LEVELS.ADMIN)

        const result = await TransactionManager.run(async (tx) => {
            const column = await ColumnRepository.findByIdBasic(columnId, tx)

            if (!column) {
                throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)
            }

            if (column.data_type === 'STATUS') {
                await _validateStatusColumnReferences({ columnId, tx })
            }

            if (column.data_type === 'NUMBER') {
                await _validateNumberColumnReferences({ columnId, tx })
            }

            const affectedValuesCount = await ItemValueRepository.countItemValuesByColumn(columnId, tx)

            if (!force && affectedValuesCount > 0) {
                throw new ConflictError(ERROR_CATALOG.CONFLICT.RESOURCE_HAS_CONTENT('a coluna', `${affectedValuesCount} itens`))
            }

            const deletedColumn = await ColumnRepository.softDelete(columnId, tx)

            await ColumnRepository.decrementOrderAfter(boardId, column.order, tx)

            return {
                column,
                deletedColumn
            }
        })

        const { column, deletedColumn } = result

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'DELETE',
            entityType: ENTITY_TYPES.COLUMN,
            entityId: columnId,
            resource: {
                workspaceId,
                boardId,
                column: { id: column.id, name: column.name }
            },
            changes: {
                before: column.name,
                after: null
            },
            snapshot: {
                before: {
                    id: column.id,
                    board_id: column.board_id,
                    name: column.name,
                    data_type: column.data_type,
                    options: column.options,
                    formula_expression: column.formula_expression,
                    settings: column.settings,
                    order: column.order,
                    deleted_at: null
                },
                after: null
            }
        })

        return deletedColumn
    },

    async move({ user, columnId, newOrder }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.COLUMN, columnId, user, PERMISSION_LEVELS.ADMIN)

        const currentColumn = await ColumnRepository.findByIdBasic(columnId)
        if (!currentColumn) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)

        const oldOrder = currentColumn.order
        const totalColumns = await ColumnRepository.countByBoard(boardId)
        const finalOrder = Math.max(0, Math.min(newOrder, totalColumns - 1))

        if (oldOrder === finalOrder) {
            return currentColumn
        }
        if (finalOrder > oldOrder) {
            await ColumnRepository.decrementOrderRange(boardId, oldOrder, finalOrder)
        } else {
            await ColumnRepository.incrementOrderRange(boardId, oldOrder, finalOrder)
        }

        const result = await ColumnRepository.updateOrder(columnId, finalOrder)

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            entityType: ENTITY_TYPES.COLUMN,
            entityId: result.id,
            action: 'MOVE',
            resource: { workspaceId, boardId, column: { id: result.id, name: result.name } },
            changes: { before: currentColumn.order, after: result.order }
        })

        return result
    },

    async updateRestrictions({ user, columnId, restrictions }) {
        const { boardId, workspaceId } = await PermissionService.check(RESOURCE_TYPES.COLUMN, columnId, user, PERMISSION_LEVELS.ADMIN)

        const column = await ColumnRepository.findById(columnId)
        if (!column) throw new NotFoundError(ERROR_CATALOG.NOT_FOUND.COLUMN)

        _checkForDuplicateRestriction(restrictions)

        const userIds = restrictions
            .filter(({ user_id }) => user_id !== null && user_id !== undefined)
            .map(({ user_id }) => user_id)

        await _validateUser(column.board_id, userIds)

        const hasChanged = _hasRestrictionsChanged(column.restrictions, restrictions)
        if (!hasChanged) return column.restrictions

        const result = await TransactionManager.run(async (tx) => {
            await ColumnRepository.deleteRestrictions(columnId, tx)

            await ColumnRepository.createRestrictions(ColumnRestrictionMapper.toPersistence(restrictions, columnId), tx)

            return await ColumnRepository.findRestrictions(columnId, tx)
        })

        EventPublisher.publish({
            actor: user,
            workspaceId,
            boardId,
            action: 'UPDATE',
            entityType: ENTITY_TYPES.COLUMN_RESTRICTION,
            entityId: columnId,
            resource: {
                workspaceId,
                boardId,
                column: { id: column.id, name: column.name }
            },
            changes: {
                before: ColumnRestrictionMapper.toPersistence(column.restrictions),
                after: ColumnRestrictionMapper.toPersistence(result)
            }
        })

        return result
    }

}

const _validateColumnSettings = ({ dataType, settings, options }) => {
    const issue = getColumnSettingsValidationIssue({
        dataType,
        settings,
        options
    })

    if (issue) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION(issue.message))
    }
}

const _validateUserDefaultValueAssociation = async ({ boardId, dataType, settings, columnName }) => {
    if (dataType !== 'USER') return

    const userIds = settings?.user?.default_value

    if (userIds === undefined) return

    await ColumnValueValidator.validateUserMembership(boardId, userIds, columnName)
}

const _validateDateStatusAssociation = async ({ boardId, dataType, settings, columnId = null, tx = null }) => {
    if (dataType !== 'DATE' || settings?.date?.mode !== 'COMPLETION_DATE') {
        return
    }

    const statusColumnId = settings.date.status_column_id

    if (columnId && statusColumnId === columnId) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('Uma coluna DATE não pode ser associada a ela mesma.'))
    }

    const statusColumn = await ColumnRepository.findByIdBasic(statusColumnId, tx)

    const isValidStatusColumn = (statusColumn && !statusColumn.deleted_at && statusColumn.board_id === boardId && statusColumn.data_type === 'STATUS')

    if (!isValidStatusColumn) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('A coluna associada ao COMPLETION_DATE deve ser uma coluna STATUS ativa do mesmo quadro.'))
    }
}

const _validateDeadlineNumberAssociation = async ({ boardId, numberColumnId, tx = null }) => {
    if (numberColumnId === undefined) return

    const numberColumn = await ColumnRepository.findByIdBasic(numberColumnId, tx)

    const isValidNumberColumn = (
        numberColumn &&
        !numberColumn.deleted_at &&
        numberColumn.board_id === boardId &&
        numberColumn.data_type === 'NUMBER' &&
        numberColumn.settings?.number?.format === 'INTEGER'
    )

    if (!isValidNumberColumn) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('A coluna associada ao DEADLINE deve ser uma coluna NUMBER com formato INTEGER ativa do mesmo quadro.'))
    }
}

const _validateDeadlineStatusAssociation = async ({ boardId, statusColumnId, tx = null }) => {
    if (statusColumnId === undefined) return

    const statusColumn = await ColumnRepository.findByIdBasic(statusColumnId, tx)

    const isValidStatusColumn = (
        statusColumn &&
        !statusColumn.deleted_at &&
        statusColumn.board_id === boardId &&
        statusColumn.data_type === 'STATUS'
    )

    if (!isValidStatusColumn) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('A coluna associada ao DEADLINE deve ser uma coluna STATUS ativa do mesmo quadro.'))
    }
}

const _validateDeadlineAssociations = async ({ boardId, dataType, settings, columnId = null, tx = null }) => {
    if (dataType !== 'DEADLINE' || !settings?.deadline) return

    const { number_column_id, status_column_id } = settings.deadline

    if (columnId && (number_column_id === columnId || status_column_id === columnId)) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_ACTION('Uma coluna DEADLINE não pode ser associada a ela mesma.'))
    }

    await Promise.all([
        _validateDeadlineNumberAssociation({
            boardId,
            numberColumnId: number_column_id,
            tx
        }),

        _validateDeadlineStatusAssociation({
            boardId,
            statusColumnId: status_column_id,
            tx
        })
    ])
}

const _validateNumberColumnReferences = async ({ columnId, tx = null }) => {
    const referencesCount = await ColumnRepository.countActiveDeadlineNumberReferences(columnId, tx)

    if (referencesCount === 0) return

    throw new ConflictError(ERROR_CATALOG.CONFLICT.NUMBER_COLUMN_IN_USE(referencesCount))
}

const _validateStatusColumnReferences = async ({ columnId, tx = null }) => {
    const [completionDateReferencesCount, deadlineReferencesCount] = await Promise.all([
        ColumnRepository.countActiveCompletionDateReferences(columnId, tx),
        ColumnRepository.countActiveDeadlineStatusReferences(columnId, tx)
    ])

    const referencesCount = completionDateReferencesCount + deadlineReferencesCount

    if (referencesCount === 0) return

    throw new ConflictError(ERROR_CATALOG.CONFLICT.STATUS_COLUMN_IN_USE(referencesCount))
}

const _checkForDuplicateRestriction = (restrictions) => {
    const identifiers = restrictions.map(r => r.user_id ?? r.board_role)

    if (new Set(identifiers).size !== identifiers.length) throw new ConflictError(ERROR_CATALOG.CONFLICT.DUPLICATE_RESTRICTION)
}

const _validateUser = async (boardId, userIds) => {
    if (!userIds.length) return

    const users = await BoardMemberRepository.findValidMemberIds(boardId, userIds)
    if (userIds.length !== users.length) throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_BOARD_USERS)

    const hasAdmin = users.some(({ role, user }) => role === 'OWNER' || role === 'ADMIN' || user.role === 'ADMIN')
    if (hasAdmin) throw new AuthorizationError(ERROR_CATALOG.AUTHORIZATION.ADMIN_RESTRICTION_FORBIDDEN)
}

const _hasRestrictionsChanged = (currentRestrictions, newRestrictions) => {
    if (currentRestrictions.length !== newRestrictions.length) return true

    const normalize = (r) => JSON.stringify({
        user_id: r.user_id ?? null,
        board_role: r.board_role ?? null,
        can_view: Boolean(r.can_view),
        can_edit: Boolean(r.can_edit)
    })

    return currentRestrictions.some((restriction, index) => {
        return normalize(restriction) !== normalize(newRestrictions[index])
    })
}

module.exports = ColumnService