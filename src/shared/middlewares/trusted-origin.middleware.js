const { AuthorizationError } = require('../errors')
const ERROR_CATALOG = require('../errors/error-catalog')

function trustedOriginMiddleware(req, res, next) {
    const origin = req.get('origin')

    if (!origin || origin !== process.env.CLIENT_URL) {
        return next(new AuthorizationError(ERROR_CATALOG.AUTHORIZATION.UNTRUSTED_ORIGIN))
    }

    next()
}

module.exports = trustedOriginMiddleware