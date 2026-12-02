
const { catchAsync } = require('../../shared/utils')
const BoardViewService = require('./board-view.service')

const BoardViewController = {

    create: catchAsync(async (req, res, next) => {
        const { board_id: boardId } = req.validated.params
        const { name, filters } = req.validated.body

        const boardView = await BoardViewService.create({
            user: req.user,
            boardId,
            name,
            filters
        })

        return res.status(201).json(boardView)
    }),

    list: catchAsync(async (req, res, next) => {
        const { board_id: boardId } = req.validated.params

        const boardViews = await BoardViewService.getByBoard({
            user: req.user,
            boardId
        })

        return res.status(200).json(boardViews)
    }),

    update: catchAsync(async (req, res, next) => {
        const { view_id: viewId } = req.validated.params
        const data = req.validated.body

        const updatedView = await BoardViewService.update({
            user: req.user,
            viewId,
            data
        })

        return res.status(200).json(updatedView)
    }),

    delete: catchAsync(async (req, res, next) => {
        const { view_id: viewId } = req.validated.params

        await BoardViewService.delete({
            user: req.user,
            viewId
        })

        return res.status(204).send()
    }),

    move: catchAsync(async (req, res, next) => {
        const { view_id: viewId } = req.validated.params
        const { new_order: newOrder } = req.validated.body

        const movedView = await BoardViewService.move({
            user: req.user,
            viewId,
            newOrder
        })

        return res.status(200).json(movedView)
    }),

}

module.exports = BoardViewController
