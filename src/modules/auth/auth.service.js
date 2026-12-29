const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const UserRepository = require('../user/user.repository')
const { AuthenticationError, AppError, ConflictError } = require('../../shared/errors')
const ERROR_CATALOG = require('../../shared/errors/error-catalog')
const { randomUUID } = require('node:crypto')

const _generateTokens = (user, sessionId) => {
    const token = jwt.sign(
        {
            id: user.id,
            role: user.role,
            sid: sessionId
        },
        process.env.JWT_SECRET,
        {
            expiresIn: '15m',
            jwtid: randomUUID()
        }
    )

    const refreshToken = jwt.sign(
        {
            id: user.id,
            sid: sessionId
        },
        process.env.JWT_REFRESH_SECRET,
        {
            expiresIn: '7d',
            jwtid: randomUUID()
        }
    )

    return { token, refreshToken }
}

const _getRefreshSession = (refreshToken) => {
    if (!refreshToken) return null

    try {
        const session = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET)

        if (!Number.isInteger(session?.id) || typeof session.sid !== 'string' || !session.sid) {
            return null
        }

        return session

    } catch (error) {
        if (error instanceof jwt.JsonWebTokenError) {
            return null
        }

        throw error
    }
}

const AuthService = {

    extractTokenFromHeader(authHeader) {
        if (!authHeader) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.TOKEN_NOT_PROVIDED)
        }

        const parts = authHeader.split(' ')

        if (parts.length !== 2) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.TOKEN_INVALID)
        }

        const [scheme, token] = parts

        if (!/^Bearer$/i.test(scheme)) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.TOKEN_INVALID)
        }

        return token
    },

    async validateToken(token) {
        if (!token) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.TOKEN_NOT_PROVIDED)
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET)
            const user = await UserRepository.findByIdForAuth(decoded.id)

            if (!user || !user.is_active) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.FAILED)
            }

            return user
        } catch (error) {
            if (error instanceof AuthenticationError) {
                throw error
            }

            const errorDef =
                error.name === 'TokenExpiredError'
                    ? ERROR_CATALOG.AUTHENTICATION.TOKEN_EXPIRED
                    : ERROR_CATALOG.AUTHENTICATION.TOKEN_INVALID

            throw new AuthenticationError(errorDef)
        }
    },

    /**
     * Autentica usuário com email e senha
     * @param {object} credentials - { email, password }
     * @returns {Promise<object>} { token, refreshToken, user }
     * @throws {AuthenticationError} Se credenciais inválidas
     */
    async authenticateUser({ email, password }) {
        const user = await UserRepository.findByEmailWithPassword(email)

        if (!user || !user.is_active) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.INVALID_CREDENTIALS)
        }

        const isValidPassword = await bcrypt.compare(password, user.password_hash)
        if (!isValidPassword) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.INVALID_CREDENTIALS)
        }

        const secret = process.env.JWT_SECRET
        const refreshSecret = process.env.JWT_REFRESH_SECRET

        if (!secret || !refreshSecret) {
            throw new AppError(
                ERROR_CATALOG.INTERNAL.MISSING_JWT_SECRET.message,
                500,
                {
                    code: ERROR_CATALOG.INTERNAL.MISSING_JWT_SECRET.code,
                    isOperational: false
                }
            )
        }

        const sessionId = randomUUID()

        const { token, refreshToken } = _generateTokens(user, sessionId)

        await UserRepository.updateRefreshToken(user.id, refreshToken)

        return {
            token,
            refreshToken,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                preferences: user.preferences,
            },
        }
    },

    /**
     * Atualiza access token usando refresh token
     * @param {string} oldRefreshToken - Refresh token anterior
     * @returns {Promise<object>} { token, refreshToken }
     * @throws {AuthenticationError} Se refresh token inválido
     */
    async refreshAccessToken(oldRefreshToken) {
        if (!oldRefreshToken) {
            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.TOKEN_NOT_PROVIDED)
        }

        try {
            const refreshSecret = process.env.JWT_REFRESH_SECRET

            const decoded = jwt.verify(oldRefreshToken, refreshSecret)

            const sessionId = decoded.sid

            if (!sessionId) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
            }

            const user = await UserRepository.findRefreshToken(decoded.id)

            if (!user || !user.is_active) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.FAILED)
            }

            const currentRefreshToken = user.refresh_token

            if (!currentRefreshToken) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
            }

            const currentSession = jwt.verify(currentRefreshToken, refreshSecret)

            if (currentSession.sid !== sessionId) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
            }

            if (currentRefreshToken !== oldRefreshToken) {
                await UserRepository.replaceRefreshToken(user.id, currentRefreshToken, null)

                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
            }

            const { token, refreshToken } = _generateTokens(user, sessionId)

            const rotated = await UserRepository.replaceRefreshToken(user.id, oldRefreshToken, refreshToken)

            if (!rotated) {
                throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
            }

            return { token, refreshToken }

        } catch (error) {
            if (error instanceof AuthenticationError) {
                throw error
            }

            throw new AuthenticationError(ERROR_CATALOG.AUTHENTICATION.SESSION_EXPIRED)
        }
    },

    /**
     * Revoga a sessão correspondente ao refresh token
     * @param {string} refreshToken
     * @returns {Promise<void>}
     */
    async logout(refreshToken) {
        const session = _getRefreshSession(refreshToken)

        if (!session) return

        for (let attempt = 0; attempt < 3; attempt++) {
            const user = await UserRepository.findRefreshToken(session.id)

            if (!user || !user.is_active || !user.refresh_token) {
                return
            }

            const currentRefreshToken = user.refresh_token
            const currentSession = _getRefreshSession(currentRefreshToken)

            if (!currentSession || currentSession.sid !== session.sid) {
                return
            }

            const revoked = await UserRepository.replaceRefreshToken(user.id, currentRefreshToken, null)

            if (revoked) return
        }

        throw new ConflictError(ERROR_CATALOG.CONFLICT.SESSION_UPDATE_IN_PROGRESS)
    },

    /**
     * Revoga todas as sessões do usuário
     * @param {number} userId - ID do usuário
     * @returns {Promise<object>} Usuário atualizado
     */
    async revokeAllSessions(userId) {
        return await UserRepository.revokeAllSessions(userId)
    },
}

module.exports = AuthService
