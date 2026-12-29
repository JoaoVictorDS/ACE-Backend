const { z } = require('zod')
const { email, password } = require('../../shared/validators/common.fields')

const loginSchema = {
    body: z.object({
        email,

        password
    })
}

const refreshTokenCookieSchema = {
    cookies: z.object({
        refreshToken: z.string().optional().catch(undefined)
    })
}

module.exports = {
    loginSchema,
    refreshTokenCookieSchema
}