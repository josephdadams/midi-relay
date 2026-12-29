const express = require('express')
const http = require('http')
const socketio = require('socket.io')

const util = require('./util.js')
const config = require('./config.js')
const notifications = require('./notifications.js')
const path = require('path')

const package_json = require('./package.json')
const VERSION = package_json.version

let server = null
let httpServer = null
let io = null

// socket.io events that are ignored while remote control is turned off
const CONTROL_EVENTS = ['sendmidi', 'refresh', 'trigger_add', 'trigger_update', 'trigger_delete']

class API {
	static start(port) {
		//starts the REST API
		server = express()

		httpServer = new http.Server(server)
		io = new socketio.Server(httpServer, { allowEIO3: true })

		server.use(express.json()) //parse json in body

		server.use(express.static(path.join(__dirname, 'static')))

		server.get('/', (req, res) => {
			res.sendFile('index.html', { root: path.join(__dirname, 'static') })
		})

		server.get('/version', function (req, res) {
			res.send({ version: VERSION })
		})

		server.get('/control_status', function (req, res) {
			res.send({ control_status: config.get('allowControl') })
		})

		// routes that send MIDI or change something stop here while remote control is turned off
		server.all(['/refresh', '/sendmidi'], function (req, res, next) {
			if (config.get('allowControl')) return next()
			res.send({ control_status: false })
		})

		server.get('/midi_outputs', function (req, res) {
			res.send(util.getMIDIOutputs())
		})

		server.get('/refresh', function (req, res) {
			util.refreshPorts()
			res.send({ result: 'refresh-command-sent' })
		})

		server.post('/sendmidi', function (req, res) {
			let midiObj = req.body

			util.sendMIDI(midiObj, function (result) {
				let commandname = midiObj.midicommand + '-sent-successfully' //this is just a hack for older versions
				res.send(result.result === 'midi-sent-successfully' ? { result: commandname } : result)
			})
		})

		server.get('/sendmidi', function (req, res) {
			let midiObj = req.query

			util.sendMIDI(midiObj, function (result) {
				let commandname = midiObj.midicommand + '-sent-successfully' //this is just a hack for older versions
				res.send(result.result === 'midi-sent-successfully' ? { result: commandname } : result)
			})
		})

		server.get('/', function (req, res) {
			res.redirect('/index.html')
		})

		server.use(function (req, res) {
			res.status(404).send({ error: true, url: req.originalUrl + ' not found.' })
		})

		io.sockets.on('connection', (socket) => {
			let ipAddr = socket.handshake.address
			socket.emit('control_status', config.get('allowControl'))

			socket.use(([event], next) => {
				if (!CONTROL_EVENTS.includes(event) || config.get('allowControl')) return next()
				socket.emit('control_status', false)
			})

			socket.on('version', function () {
				socket.emit('version', VERSION)
			})

			socket.on('control_status', function () {
				socket.emit('control_status', config.get('allowControl'))
			})

			socket.on('midi_outputs', function () {
				socket.emit('midi_outputs', util.getMIDIOutputs())
			})

			socket.on('refresh', function () {
				util.refreshPorts()
			})

			socket.on('sendmidi', function (midiObj) {
				if (midiObj) {
					try {
						util.sendMIDI(midiObj, function (result) {
							socket.emit('result', result)
						})
					} catch (error) {
						// a malformed message must not become an uncaught exception
						socket.emit('result', { result: 'error', error: error.message })
					}
				}
			})

			socket.on('getMidiInputs', function () {
				socket.emit('midi_inputs', util.getMIDIInputs())
			})

			socket.on('getTriggers', function () {
				socket.emit('triggers', util.getTriggers())
			})

			socket.on('getTriggers_download', function () {
				socket.emit('triggers_download', util.getTriggers())
			})

			socket.on('trigger_add', function (triggerObj) {
				if (triggerObj) {
					util.addTrigger(triggerObj)
				}
			})

			socket.on('trigger_update', function (triggerObj) {
				if (triggerObj) {
					util.updateTrigger(triggerObj)
				}
			})

			socket.on('trigger_delete', function (triggerObj) {
				if (triggerObj) {
					util.deleteTrigger(triggerObj)
				}
			})
		})

		let listenErrorShown = false

		httpServer.on('listening', () => {
			console.log('REST/Socket.io API server started on: ' + port)
		})

		httpServer.on('error', (error) => {
			if (error.code !== 'EADDRINUSE') throw error

			if (!listenErrorShown) {
				listenErrorShown = true
				notifications.showNotification({
					title: 'Error',
					body: `Unable to start server on port ${port}. Is midi-relay already running?`,
					showNotification: true,
				})
			}

			// Headless: exit and let the service manager restart us
			if (!process.versions.electron) throw error

			// Desktop: keep trying, the port may be released by a copy that is still shutting down
			setTimeout(() => httpServer.listen(port), 5000)
		})

		httpServer.listen(port)

		util.startUp()
	}

	static sendControlStatus() {
		io.sockets.emit('control_status', config.get('allowControl'))
	}

	static sendMIDIBack(midiObj) {
		io.sockets.emit('midi_back', midiObj)
	}
}

module.exports = API
