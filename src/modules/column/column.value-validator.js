const BoardMemberRepository = require('../board-member/board-member.repository')
const { ValidationError } = require('../../shared/errors')
const { splitIdList } = require('../../shared/utils')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')

const STATUS_VALUES = Object.freeze([
    'NOT_STARTED',
    'IN_PROGRESS',
    'WAITING',
    'BLOCKED',
    'COMPLETED',
    'CANCELED'
])

const NUMBER_FORMAT_PATTERNS = Object.freeze({
    INTEGER: /^-?\d+$/,
    DECIMAL: /^-?\d+(?:\.\d+)?$/
})

class ColumnValueValidator {

    /**
     * Verifica se valor é vazio
     * @private
     * @param {*} val
     * @returns {boolean}
     */
    static _isEmpty(val) {
        return (
            val === null ||
            val === undefined ||
            (Array.isArray(val) && val.length === 0) ||
            String(val).trim() === '' ||
            val === 'null' ||
            val === '[]'
        )
    }

    /**
     * Valida e normaliza valor conforme tipo de coluna
     * @param {object} column - Coluna com { data_type, options, board_id }
     * @param {*} value - Valor a validar
     * @returns {Promise<string | { start_date: string|null, due_date: string|null }>} Valor normalizado
     * @throws {ValidationError} Se valor inválido
     */
    static async validate(column, value) {
        if (column.data_type === 'DEADLINE') {
            if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) {
                return ''
            }

            return this._validateDeadline(value, column.name)
        }

        if (this._isEmpty(value)) {
            return ''
        }

        const sentValue = String(value).trim()

        switch (column.data_type) {
            case 'TEXT':
            case 'URL':
            case 'LONG_TEXT':
                return sentValue

            case 'SELECT':
                return this._validateSelect(column, sentValue)

            case 'NUMBER':
                return this._validateNumber(
                    sentValue,
                    column.name,
                    column.settings?.number?.format ?? 'DECIMAL'
                )

            case 'DATE':
                return this._validateDate(sentValue, column.name)

            case 'CHECKBOX':
                return this._validateCheckbox(sentValue)

            case 'USER':
                return this._validateUser(value, column.name, column.board_id)

            case 'FORMULA':
                return sentValue

            case 'STATUS':
                return this._validateStatus(sentValue, column.name)

            default:
                return sentValue
        }
    }

    /**
 * Valida valor DEADLINE
 * @private
 * @param {*} value
 * @param {string} columnName
 * @returns {{ start_date: string|null, due_date: string|null }}
 * @throws {ValidationError}
 */
    static _validateDeadline(value, columnName) {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'deve ser um objeto de prazo válido'
                )
            )
        }

        const allowedProperties = ['start_date', 'due_date']
        const receivedProperties = Object.keys(value)

        const hasInvalidProperties = receivedProperties.some(
            property => !allowedProperties.includes(property)
        )

        const hasMissingProperties = allowedProperties.some(
            property => !Object.prototype.hasOwnProperty.call(value, property)
        )

        if (hasInvalidProperties || hasMissingProperties) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'deve possuir somente as propriedades start_date e due_date'
                )
            )
        }

        const startDate = this._validateDeadlineDate(value.start_date, columnName, 'início')
        const dueDate = this._validateDeadlineDate(value.due_date, columnName, 'prazo final')

        if (startDate && dueDate && dueDate < startDate) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'não pode possuir prazo final anterior à data de início'
                )
            )
        }

        return {
            start_date: startDate,
            due_date: dueDate
        }
    }

    /**
     * Valida uma data opcional do DEADLINE
     * @private
     * @param {*} value
     * @param {string} columnName
     * @param {string} fieldLabel
     * @returns {string|null}
     */
    static _validateDeadlineDate(value, columnName, fieldLabel) {
        if (value === null || value === '') {
            return null
        }

        if (typeof value !== 'string') {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    `a data de ${fieldLabel} deve ser uma string no formato YYYY-MM-DD`
                )
            )
        }

        return this._validateDate(value, columnName)
    }

    /**
     * Valida valor SELECT
     * @private
     * @param {object} column
     * @param {string} sentValue
     * @returns {string}
     * @throws {ValidationError}
     */
    static _validateSelect(column, sentValue) {
        const allowedOptions = column.options || []

        if (!allowedOptions.includes(sentValue)) {
            throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                column.name,
                `deve ser uma das opções válidas: ${allowedOptions.join(', ')}`
            ))
        }

        return sentValue
    }

    /**
     * Valida valor NUMBER conforme o formato configurado
     * @private
     * @param {string} sentValue
     * @param {string} columnName
     * @param {'INTEGER'|'DECIMAL'} format
     * @returns {string}
     * @throws {ValidationError}
     */
    static _validateNumber(sentValue, columnName, format = 'DECIMAL') {
        const pattern = NUMBER_FORMAT_PATTERNS[format]

        if (!pattern) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'possui um formato numérico inválido'
                )
            )
        }

        if (!pattern.test(sentValue)) {
            const message = format === 'INTEGER'
                ? 'deve ser um número inteiro válido'
                : 'deve ser um número válido'

            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    message
                )
            )
        }

        return sentValue
    }

    /**
     * Valida valor DATE
     * @private
     * @param {string} sentValue
     * @param {string} columnName
     * @returns {string}
     * @throws {ValidationError}
     */
    static _validateDate(sentValue, columnName) {
        const datePattern = /^\d{4}-\d{2}-\d{2}$/

        if (!datePattern.test(sentValue)) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'deve estar no formato YYYY-MM-DD'
                )
            )
        }

        const date = new Date(`${sentValue}T00:00:00.000Z`)

        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== sentValue) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    'deve ser uma data válida'
                )
            )
        }

        return date.toISOString()
    }

    /**
     * Valida valor CHECKBOX
     * @private
     * @param {string} sentValue
     * @returns {string}
     */
    static _validateCheckbox(sentValue) {
        const boolValue = sentValue.toLowerCase() === 'true' || sentValue === '1'
        return boolValue ? 'true' : 'false'
    }

    /**
     * Valida valor USER (pode ser array ou string com IDs) e confere membership
     * @private
     * @param {*} value
     * @param {string} columnName
     * @param {number} boardId
     * @returns {Promise<string>}
     * @throws {ValidationError}
     */
    static async _validateUser(value, columnName, boardId) {
        const rawIds = splitIdList(value)

        const numericIds = rawIds.map(id => {
            const parsed = Number(id)

            if (isNaN(parsed) || parsed <= 0 || !Number.isInteger(parsed)) {
                throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    `contém um ID de usuário inválido: "${id}"`
                ))
            }

            return parsed
        })

        // Remove duplicatas e ordena
        const cleanIds = [...new Set(numericIds)].sort((a, b) => a - b)

        if (cleanIds.length === 0) {
            throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                columnName,
                'requer ao menos um usuário válido'
            ))
        }

        await this.validateUserMembership(boardId, cleanIds, columnName)

        return cleanIds.join(', ')
    }

    /**
     * Valida se usuários são membros do quadro
     * @param {number} boardId
     * @param {array} userIds
     * @param {string} columnName
     * @returns {Promise<boolean>}
     * @throws {ValidationError}
     */
    static async validateUserMembership(boardId, userIds, columnName) {
        const validMembersCount = await BoardMemberRepository.countValidMembers(boardId, userIds)

        if (validMembersCount !== userIds.length) {
            throw new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                columnName,
                'deve referenciar apenas usuários que são membros deste quadro'
            ))
        }

        return true
    }

    /**
     * Valida valor STATUS
     * @private
     * @param {string} sentValue
     * @param {string} columnName
     * @returns {string}
     * @throws {ValidationError}
     */
    static _validateStatus(sentValue, columnName) {
        if (!STATUS_VALUES.includes(sentValue)) {
            throw new ValidationError(
                ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(
                    columnName,
                    `deve ser um dos status válidos: ${STATUS_VALUES.join(', ')}`
                )
            )
        }

        return sentValue
    }
}

module.exports = ColumnValueValidator