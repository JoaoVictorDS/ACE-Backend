
const ColumnRepository = require('../column/column.repository')
const ColumnValueValidator = require('../column/column.value-validator')
const { ValidationError } = require('../../shared/errors')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')

const OPERATORS_BY_TYPE = Object.freeze({
    TEXT: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    LONG_TEXT: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty'],
    SELECT: ['is', 'is_not', 'is_empty', 'is_not_empty'],
    STATUS: ['is', 'is_not', 'is_empty', 'is_not_empty'],
    NUMBER: ['equals', 'not_equals', 'greater_than', 'less_than', 'is_empty', 'is_not_empty'],
    DATE: ['is', 'before', 'after', 'is_empty', 'is_not_empty'],
    USER: ['contains', 'not_contains', 'is_empty', 'is_not_empty'],
    FORMULA: ['equals', 'not_equals', 'contains', 'not_contains', 'is_empty', 'is_not_empty']
})

const EMPTY_OPERATORS = ['is_empty', 'is_not_empty']

const DEFAULT_FILTERS = Object.freeze({
    version: 1,
    logic: 'AND',
    conditions: []
})

class BoardViewFilterValidator {

    static async validate(boardId, filters = DEFAULT_FILTERS) {
        this._validateStructure(filters)

        if (filters.conditions.length === 0) {
            return {
                version: 1,
                logic: filters.logic,
                conditions: []
            }
        }

        const columns = await ColumnRepository.findByBoard(boardId)

        const activeColumns = columns.filter(column => column.deleted_at === null)
        const columnsMap = new Map(activeColumns.map(column => [column.id, column]))

        const conditions = await Promise.all(filters.conditions.map(condition => this._validateCondition(condition, columnsMap)))

        return {
            version: 1,
            logic: filters.logic,
            conditions
        }
    }

    static _validateStructure(filters) {
        const isObject = filters !== null && typeof filters === 'object' && !Array.isArray(filters)

        if (!isObject) {
            this._throwInvalidFilter('deve ser um objeto válido')
        }

        if (filters.version !== 1) {
            this._throwInvalidFilter('versão dos filtros inválida')
        }

        if (!['AND', 'OR'].includes(filters.logic)) {
            this._throwInvalidFilter('a lógica deve ser AND ou OR')
        }

        if (!Array.isArray(filters.conditions)) {
            this._throwInvalidFilter('as condições devem ser uma lista')
        }
    }

    static async _validateCondition(condition, columnsMap) {
        const isObject = condition !== null && typeof condition === 'object' && !Array.isArray(condition)

        if (!isObject) {
            this._throwInvalidFilter('contém uma condição inválida')
        }

        const columnId = Number(condition.column_id)

        if (!Number.isSafeInteger(columnId) || columnId <= 0) {
            this._throwInvalidFilter('contém um identificador de coluna inválido')
        }

        const column = columnsMap.get(columnId)

        if (!column) {
            this._throwInvalidFilter(`a coluna ${columnId} não existe ou está excluída`)
        }

        const allowedOperators = OPERATORS_BY_TYPE[column.data_type]

        if (!allowedOperators) {
            this._throwInvalidFilter(`o tipo de coluna "${column.data_type}" ainda não possui suporte a filtros`)
        }

        const operator = typeof condition.operator === 'string'
            ? condition.operator.trim().toLowerCase()
            : ''

        if (!allowedOperators.includes(operator)) {
            this._throwInvalidFilter(`o operador "${condition.operator}" não é permitido para a coluna "${column.name}"`)
        }

        const normalizedCondition = {
            column_id: columnId,
            operator
        }

        if (EMPTY_OPERATORS.includes(operator)) {
            return normalizedCondition
        }

        normalizedCondition.value = await this._validateValue(column, condition.value)

        return normalizedCondition
    }

    static async _validateValue(column, value) {
        if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
            this._throwInvalidFilter(`a condição da coluna "${column.name}" exige um valor`)
        }

        const normalizedValue = await ColumnValueValidator.validate(column, value)

        if (normalizedValue === '') {
            this._throwInvalidFilter(`o valor da condição da coluna "${column.name}" não pode ser vazio`)
        }

        if (column.data_type === 'USER' && normalizedValue.includes(',')) {
            this._throwInvalidFilter(`a condição da coluna "${column.name}" deve referenciar apenas um usuário`)
        }

        return normalizedValue
    }

    static _throwInvalidFilter(message) {
        throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_FIELD('filtros', message))
    }

}

module.exports = BoardViewFilterValidator
