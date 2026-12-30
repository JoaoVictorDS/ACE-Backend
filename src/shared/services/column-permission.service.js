const PermissionService = require('./permission.service')

const ColumnPermissionService = {

    resolve({ user, boardRole, restrictions = [] }) {
        const isPrivileged = user.role === 'ADMIN' || PermissionService.isPrivileged(boardRole)

        if (isPrivileged) {
            return {
                canView: true,
                canEdit: true
            }
        }

        const restriction = restrictions.find(r => r.user_id === user.id || (r.board_role != null && r.board_role === boardRole))
        const canView = restriction ? restriction.can_view : true
        const canEdit = canView && (restriction ? restriction.can_edit : true)

        return { canView, canEdit }
    },

}

module.exports = ColumnPermissionService