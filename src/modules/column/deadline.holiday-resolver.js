
const Holidays = require('date-holidays')

const appConfig = require('../../config/app.config')
const { ValidationError } = require('../../shared/errors')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')

const HOLIDAY_OPTIONS = {
    types: ['public'],
    timezone: appConfig.timeZone,
    languages: 'pt'
}

const nationalCalendar = new Holidays(
    appConfig.location.countryCode,
    HOLIDAY_OPTIONS
)

const stateCalendar = new Holidays(
    appConfig.location.countryCode,
    appConfig.location.stateCode,
    HOLIDAY_OPTIONS
)

const createInvalidColumnValueError = (predicate) => {
    return new ValidationError(ERROR_CATALOG.VALIDATION.INVALID_COLUMN_VALUE('DEADLINE', predicate))
}

const getPublicHolidayDates = (calendar, year) => {
    return calendar.getHolidays(year)
        .filter(({ type }) => type === 'public')
        .map(({ date }) => date.slice(0, 10))
}

const resolveDeadlineHolidayDates = ({ holidaySources, startYear, endYear = startYear }) => {
    if (!Array.isArray(holidaySources)) {
        throw createInvalidColumnValueError('não recebeu fontes de feriados válidas')
    }

    const unsupportedSources = holidaySources.filter(source => (
        !['NATIONAL', 'STATE'].includes(source)
    ))

    if (unsupportedSources.length > 0) {
        throw createInvalidColumnValueError(`utiliza fontes de feriados ainda não disponíveis: ${unsupportedSources.join(', ')}`)
    }

    if (holidaySources.length === 0) {
        return []
    }

    if (!Number.isInteger(startYear) || !Number.isInteger(endYear) || startYear < 1 || endYear > 9999 || startYear > endYear) {
        throw createInvalidColumnValueError('recebeu um intervalo de anos inválido para calcular os feriados')
    }

    const selectedSources = new Set(holidaySources)
    const resolvedDates = new Set()

    for (let year = startYear; year <= endYear; year++) {
        const nationalDates = getPublicHolidayDates(nationalCalendar, year)

        if (selectedSources.has('NATIONAL')) {
            nationalDates.forEach(date => resolvedDates.add(date))
        }

        if (selectedSources.has('STATE')) {
            const nationalDateSet = new Set(nationalDates)

            const stateDates = getPublicHolidayDates(stateCalendar, year)

            stateDates
                .filter(date => !nationalDateSet.has(date))
                .forEach(date => resolvedDates.add(date))
        }
    }

    return [...resolvedDates].sort()
}

module.exports = {
    resolveDeadlineHolidayDates
}
