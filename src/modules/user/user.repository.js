const prisma = require('../../config/prisma')

const UserRepository = {

    async findByIdPrivate(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, name: true, email: true, role: true, preferences: true }
        })
    },

    async findByIdPublic(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, name: true, email: true, role: true }
        })
    },

    async findByIdForAuth(userId) {
        return prisma.user.findFirst({
            where: { id: userId },
            select: {
                id: true,
                role: true,
                name: true,
                is_active: true,
            }
        })
    },

    async findByEmailWithPassword(email) {
        return prisma.user.findUnique({
            where: { email: email.toLowerCase() },
            select: {
                id: true,
                name: true,
                email: true,
                password_hash: true,
                preferences: true,
                role: true,
                refresh_token: true,
                is_active: true,
            }
        })
    },

    async findByIdWithPassword(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                password_hash: true,
                is_active: true
            }
        })
    },

    async updateRefreshToken(userId, refreshToken) {
        return prisma.user.update({
            where: { id: userId },
            data: { refresh_token: refreshToken }
        })
    },

    async replaceRefreshToken(userId, currentRefreshToken, newRefreshToken) {
        const result = await prisma.user.updateMany({
            where: {
                id: userId,
                is_active: true,
                refresh_token: currentRefreshToken
            },
            data: {
                refresh_token: newRefreshToken
            }
        })

        return result.count === 1
    },

    async findRefreshToken(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                role: true,
                refresh_token: true,
                is_active: true,
            },
        })
    },

    async revokeAllSessions(userId) {
        return prisma.user.update({
            where: { id: userId },
            data: { refresh_token: null }
        })
    },

    async findByEmail(email) {
        return prisma.user.findUnique({
            where: { email: email.toLowerCase(), is_active: true },
            select: { id: true, name: true, role: true }
        })
    },

    async findValidUsersForMention(usersIds, boardId) {
        if (usersIds.length === 0) return []

        return prisma.user.findMany({
            where: {
                id: {
                    in: usersIds
                },
                is_active: true,
                board_members: {
                    some: { board_id: boardId }
                }
            },
            select: { id: true }
        })
    },

    async create(name, email, passwordHash, role = 'MEMBER', preferences, tx = null) {
        const client = tx || prisma

        return client.user.create({
            data: {
                name,
                email,
                password_hash: passwordHash,
                role,
                preferences
            }
        })
    },

    async findAllUsers() {
        return prisma.user.findMany({
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                preferences: true,
                is_active: true
            },
            orderBy: { role: 'asc' }
        })
    },

    async findUserDeletionContext(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            include: {
                workspace_members: {
                    where: { role: { in: ['ADMIN', 'OWNER'] }, workspace: { deleted_at: null } },
                    include: { workspace: { include: { _count: { select: { workspace_members: { where: { role: { in: ['ADMIN', 'OWNER'] } } } } } } } }
                },
                board_members: {
                    where: { role: { in: ['ADMIN', 'OWNER'] }, board: { deleted_at: null } },
                    include: { board: { include: { _count: { select: { board_members: { where: { role: { in: ['ADMIN', 'OWNER'] } } } } } } } }
                }
            }
        })
    },

    async findUserReactivationContext(userId) {
        return prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                is_active: true
            }
        })
    },

    async countActiveAdmins() {
        return prisma.user.count({
            where: { role: 'ADMIN', is_active: true }
        })
    },

    async update(userId, data = {}) {
        return prisma.user.update({
            where: { id: userId },
            data,
            select: {
                id: true,
                name: true,
                email: true,
                role: true,
                preferences: true
            }
        })
    },

    async delete(userId, userName, tx = null) {
        const client = tx || prisma

        return client.user.update({
            where: { id: userId },
            data: {
                is_active: false,
                name: `Usuário Desativado (${userName})`,
                refresh_token: null
            }
        })
    },

    async reactivate(userId) {
        return prisma.user.update({
            where: { id: userId },
            data: {
                is_active: true
            }
        })
    },

    async findActiveUsersWithAvailabilityByDate(workDate, tx = null) {
        const client = tx || prisma

        return client.user.findMany({
            where: {
                is_active: true
            },
            orderBy: [
                { name: 'asc' },
                { id: 'asc' }
            ],
            select: {
                id: true,
                name: true,
                availability_days: {
                    where: {
                        work_date: workDate
                    },
                    select: {
                        periods: {
                            orderBy: [
                                { started_time: 'desc' },
                                { id: 'desc' }
                            ],
                            take: 1,
                            select: {
                                status: true,
                                started_time: true
                            }
                        }
                    }
                }
            }
        })
    },

}

module.exports = UserRepository