
const express = require('express')
const router = express.Router({ mergeParams: true })

const { authMiddleware, validationMiddleware } = require('../../shared/middlewares')
const { createBoardViewSchema, listBoardViewsSchema } = require('./board-view.validator')
const BoardViewController = require('./board-view.controller')

router.post('/', authMiddleware, validationMiddleware(createBoardViewSchema), BoardViewController.create)
router.get('/', authMiddleware, validationMiddleware(listBoardViewsSchema), BoardViewController.list)

module.exports = router
