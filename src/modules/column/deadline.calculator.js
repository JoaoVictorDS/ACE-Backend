const { resolveDeadlineHolidayDates } = require('./deadline.holiday-resolver')
const { ValidationError } = require('../../shared/errors')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')

const DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00\.000Z)?$/

const createInvalidColumnValueError = (columnName, predicate) => {
    return new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE(columnName, predicate))
}

const createInvalidDurationError = (duration) => {
    return new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_VALUE(duration, 'uma duração inteira não negativa'))
}

const normalizeDate = (value, fieldName, columnName) => {
    if (typeof value !== 'string') {
        throw createInvalidColumnValueError(columnName, `${fieldName} deve ser uma data válida`)
    }

    const match = value.match(DATE_PATTERN)

    if (!match) {
        throw createInvalidColumnValueError(columnName, `${fieldName} deve estar no formato YYYY-MM-DD ou ISO UTC à meia-noite`)
    }

    const date = new Date(`${match[1]}T00:00:00.000Z`)

    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== match[1]) {
        throw createInvalidColumnValueError(columnName, `${fieldName} contém uma data inválida`)
    }

    return match[1]
}

const toCanonicalDate = (date) => {
    return `${date}T00:00:00.000Z`
}

const addCalendarDays = (date, columnName) => {
    const result = new Date(`${date}T00:00:00.000Z`)

    result.setUTCDate(result.getUTCDate() + 1)

    if (!Number.isFinite(result.getTime())) {
        throw createInvalidColumnValueError(columnName, 'resultou em uma data fora do intervalo permitido')
    }

    const nextDate = result.toISOString().slice(0, 10)

    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
        throw createInvalidColumnValueError(columnName, 'resultou em uma data fora do intervalo permitido')
    }

    return nextDate
}

const normalizeDuration = (duration) => {
    if (duration === null || duration === undefined) {
        return null
    }

    if (typeof duration === 'string' && duration.trim() === '') {
        return null
    }

    if (typeof duration !== 'number' && typeof duration !== 'string') {
        throw createInvalidDurationError(duration)
    }

    if (typeof duration === 'string' && !/^\d+$/.test(duration.trim())) {
        throw createInvalidDurationError(duration)
    }

    const normalizedDuration = Number(duration)

    if (!Number.isSafeInteger(normalizedDuration) || normalizedDuration < 0) {
        throw createInvalidDurationError(duration)
    }

    return normalizedDuration
}

const normalizeHolidayDates = (holidayDates, columnName) => {
    if (!Array.isArray(holidayDates)) {
        throw createInvalidColumnValueError(columnName, 'não recebeu uma lista válida de feriados')
    }

    return holidayDates.map((date, index) => {
        return normalizeDate(date, `Feriado ${index + 1}`, columnName)
    })
}

const createDeadlineDateChecker = ({ holidaySources = [], holidayDates = [], columnName }) => {
    if (!Array.isArray(holidaySources)) {
        throw createInvalidColumnValueError(columnName, 'não recebeu fontes de feriados válidas')
    }

    const holidaySet = new Set(normalizeHolidayDates(holidayDates, columnName))
    const resolvedYears = new Set()

    return (date, countWeekends) => {
        const year = Number(date.slice(0, 4))

        if (holidaySources.length > 0 && !resolvedYears.has(year)) {
            const resolvedDates = resolveDeadlineHolidayDates({
                holidaySources,
                startYear: year
            })

            normalizeHolidayDates(resolvedDates, columnName)
                .forEach(holidayDate => holidaySet.add(holidayDate))

            resolvedYears.add(year)
        }

        return isEligibleDate(date, countWeekends, holidaySet)
    }
}

const isEligibleDate = (date, countWeekends, holidaySet) => {
    const dayOfWeek = new Date(`${date}T00:00:00.000Z`).getUTCDay()

    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6

    if (!countWeekends && isWeekend) {
        return false
    }

    return !holidaySet.has(date)
}

const findNextEligibleDate = (date, countWeekends, isEligible, columnName) => {
    let currentDate = date

    while (!isEligible(currentDate, countWeekends)) {
        currentDate = addCalendarDays(currentDate, columnName)
    }

    return currentDate
}

const calculateDeadlineDates = ({ duration, startDate, today, includeStartDate, countWeekends, holidaySources = [], holidayDates = [], columnName = 'DEADLINE' }) => {
    const normalizedDuration = normalizeDuration(duration)

    const hasStartDate = (
        startDate !== null &&
        startDate !== undefined &&
        startDate !== ''
    )

    const normalizedStartDate = hasStartDate
        ? normalizeDate(startDate, 'startDate', columnName)
        : null

    if (normalizedDuration === null || normalizedDuration === 0) {
        return {
            start_date: normalizedStartDate
                ? toCanonicalDate(normalizedStartDate)
                : null,
            due_date: null
        }
    }

    const isEligible = createDeadlineDateChecker({
        holidaySources,
        holidayDates,
        columnName
    })

    let effectiveStartDate

    if (normalizedStartDate) {
        effectiveStartDate = normalizedStartDate
    } else {
        effectiveStartDate = normalizeDate(today, 'today', columnName)

        if (!includeStartDate) {
            effectiveStartDate = addCalendarDays(effectiveStartDate, columnName)
        }

        effectiveStartDate = findNextEligibleDate(
            effectiveStartDate,
            countWeekends,
            isEligible,
            columnName
        )
    }

    let currentDate = effectiveStartDate
    let countedDays = isEligible(currentDate, countWeekends) ? 1 : 0

    while (countedDays < normalizedDuration) {
        currentDate = addCalendarDays(currentDate, columnName)

        if (isEligible(currentDate, countWeekends)) {
            countedDays++
        }
    }

    return {
        start_date: toCanonicalDate(effectiveStartDate),
        due_date: toCanonicalDate(currentDate)
    }
}

const countEligibleDeadlineDays = ({ startDate, dueDate, countWeekends, holidaySources = [], holidayDates = [], columnName = 'DEADLINE' }) => {
    if (startDate === null || startDate === undefined || startDate === '' || dueDate === null || dueDate === undefined || dueDate === '') {
        return null
    }

    const firstDate = normalizeDate(startDate, 'startDate', columnName)
    const lastDate = normalizeDate(dueDate, 'dueDate', columnName)

    if (lastDate < firstDate) {
        throw createInvalidColumnValueError(columnName, 'não pode ter uma data final anterior à data inicial')
    }

    const isEligible = createDeadlineDateChecker({
        holidaySources,
        holidayDates,
        columnName
    })

    let currentDate = firstDate
    let countedDays = 0

    while (currentDate <= lastDate) {
        if (isEligible(currentDate, countWeekends)) {
            countedDays++
        }

        if (currentDate < lastDate) {
            currentDate = addCalendarDays(currentDate, columnName)
        } else {
            break
        }
    }

    return countedDays
}

module.exports = {
    calculateDeadlineDates,
    countEligibleDeadlineDays
}
