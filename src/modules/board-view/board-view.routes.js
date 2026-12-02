const express = require('express')
const router = express.Router()

const { authMiddleware, validationMiddleware } = require('../../shared/middlewares')
const { updateBoardViewSchema, deleteBoardViewSchema, moveBoardViewSchema } = require('./board-view.validator')
const BoardViewController = require('./board-view.controller')

router.patch('/:view_id/move', authMiddleware, validationMiddleware(moveBoardViewSchema), BoardViewController.move)
router.patch('/:view_id', authMiddleware, validationMiddleware(updateBoardViewSchema), BoardViewController.update)
router.delete('/:view_id', authMiddleware, validationMiddleware(deleteBoardViewSchema), BoardViewController.delete)

module.exports = router