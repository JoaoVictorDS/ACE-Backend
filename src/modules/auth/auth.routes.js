const express = require('express')
const router = express.Router()

const { authLimiter, validationMiddleware } = require('../../shared/middlewares')
const trustedOriginMiddleware = require('../../shared/middlewares/trusted-origin.middleware')
const { loginSchema, refreshTokenCookieSchema } = require('./auth.validator')
const AuthController = require('./auth.controller')

router.post('/login', trustedOriginMiddleware, authLimiter, validationMiddleware(loginSchema), AuthController.login)
router.post('/refresh', trustedOriginMiddleware, validationMiddleware(refreshTokenCookieSchema), AuthController.refresh)
router.post('/logout', trustedOriginMiddleware, validationMiddleware(refreshTokenCookieSchema), AuthController.logout)

module.exports = router