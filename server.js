const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

class MultiplayerServer {
    constructor(port = 8080) {
        this.server = new WebSocket.Server({ port });
        this.rooms = new Map();
        this.clients = new Map();
        this.roomCodes = new Map();
        
        console.log(`Multiplayer сервер запущен на порту ${port}`);
        
        this.setupEventHandlers();
    }
    
    setupEventHandlers() {
        this.server.on('connection', (ws) => {
            const clientId = uuidv4();
            const client = {
                id: clientId,
                ws: ws,
                username: `player${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`,
                roomId: null,
                isHost: false
            };
            
            this.clients.set(clientId, client);
            
            ws.on('message', (data) => {
                try {
                    const message = JSON.parse(data);
                    this.handleMessage(clientId, message);
                } catch (error) {
                    console.error('Ошибка обработки сообщения:', error);
                }
            });
            
            ws.on('close', () => {
                this.handleDisconnect(clientId);
            });
            
            // Отправляем приветственное сообщение
            ws.send(JSON.stringify({
                type: 'connected',
                clientId: clientId,
                username: client.username
            }));
        });
    }
    
    generateRoomCode() {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let code;
        
        do {
            code = '';
            for (let i = 0; i < 5; i++) {
                if (i < 2) {
                    code += chars.charAt(Math.floor(Math.random() * 26));
                } else {
                    code += chars.charAt(26 + Math.floor(Math.random() * 10));
                }
            }
        } while (this.roomCodes.has(code));
        
        return code;
    }
    
    handleMessage(clientId, message) {
        const client = this.clients.get(clientId);
        if (!client) return;
        
        switch (message.type) {
            case 'set_username':
                this.setUsername(clientId, message.username);
                break;
                
            case 'create_room':
                this.createRoom(clientId, message.maxPlayers);
                break;
                
            case 'join_room':
                this.joinRoom(clientId, message.roomCode);
                break;
                
            case 'leave_room':
                this.leaveRoom(clientId);
                break;
                
            case 'start_game':
                this.startGame(clientId);
                break;
                
            case 'end_game':
                this.endGame(clientId);
                break;
                
            case 'send_message':
                this.sendMessage(clientId, message.content);
                break;
                
            case 'send_private_message':
                this.sendPrivateMessage(clientId, message.targetUsername, message.content);
                break;
                
            case 'get_room_info':
                this.sendRoomInfo(clientId);
                break;
        }
    }
    
    setUsername(clientId, username) {
        const client = this.clients.get(clientId);
        if (!username || username.trim() === '') return;
        
        const oldUsername = client.username;
        client.username = username.trim();
        
        // Уведомляем клиента об изменении имени
        client.ws.send(JSON.stringify({
            type: 'username_changed',
            oldUsername: oldUsername,
            newUsername: client.username
        }));
        
        // Если клиент в комнате, уведомляем других участников
        if (client.roomId) {
            this.broadcastToRoom(client.roomId, {
                type: 'user_renamed',
                oldUsername: oldUsername,
                newUsername: client.username,
                clientId: clientId
            }, clientId);
        }
    }
    
    createRoom(clientId, maxPlayers = 4) {
        const client = this.clients.get(clientId);
        if (!client || client.roomId) return;
        
        const roomCode = this.generateRoomCode();
        const roomId = uuidv4();
        
        const room = {
            id: roomId,
            code: roomCode,
            hostId: clientId,
            clients: new Set([clientId]),
            maxPlayers: Math.min(Math.max(parseInt(maxPlayers) || 4, 2), 20),
            gameStarted: false,
            messages: []
        };
        
        this.rooms.set(roomId, room);
        this.roomCodes.set(roomCode, roomId);
        client.roomId = roomId;
        client.isHost = true;
        
        // Уведомляем клиента
        client.ws.send(JSON.stringify({
            type: 'room_created',
            roomCode: roomCode,
            roomId: roomId,
            maxPlayers: room.maxPlayers
        }));
        
        console.log(`Комната создана: ${roomCode} (ID: ${roomId})`);
    }
    
    joinRoom(clientId, roomCode) {
        const client = this.clients.get(clientId);
        if (!client || client.roomId) return;
        
        const roomId = this.roomCodes.get(roomCode);
        if (!roomId) {
            client.ws.send(JSON.stringify({
                type: 'error',
                message: 'Комната не найдена'
            }));
            return;
        }
        
        const room = this.rooms.get(roomId);
        if (!room) {
            client.ws.send(JSON.stringify({
                type: 'error',
                message: 'Комната не найдена'
            }));
            return;
        }
        
        if (room.clients.size >= room.maxPlayers) {
            client.ws.send(JSON.stringify({
                type: 'error',
                message: 'Комната заполнена'
            }));
            return;
        }
        
        if (room.gameStarted) {
            client.ws.send(JSON.stringify({
                type: 'error',
                message: 'Игра уже началась'
            }));
            return;
        }
        
        // Добавляем клиента в комнату
        room.clients.add(clientId);
        client.roomId = roomId;
        client.isHost = false;
        
        // Отправляем информацию о комнате новому участнику
        const players = Array.from(room.clients).map(id => {
            const c = this.clients.get(id);
            return {
                id: id,
                username: c.username,
                isHost: c.isHost
            };
        });
        
        client.ws.send(JSON.stringify({
            type: 'room_joined',
            roomCode: room.code,
            roomId: roomId,
            hostId: room.hostId,
            players: players,
            maxPlayers: room.maxPlayers,
            gameStarted: room.gameStarted
        }));
        
        // Уведомляем других участников комнаты
        this.broadcastToRoom(roomId, {
            type: 'user_joined',
            clientId: clientId,
            username: client.username
        }, clientId);
        
        console.log(`${client.username} присоединился к комнате ${roomCode}`);
    }
    
    leaveRoom(clientId) {
        const client = this.clients.get(clientId);
        if (!client || !client.roomId) return;
        
        const roomId = client.roomId;
        const room = this.rooms.get(roomId);
        if (!room) return;
        
        const wasHost = client.isHost;
        const username = client.username;
        
        // Удаляем клиента из комнаты
        room.clients.delete(clientId);
        client.roomId = null;
        client.isHost = false;
        
        // Уведомляем клиента
        client.ws.send(JSON.stringify({
            type: 'room_left'
        }));
        
        // Уведомляем других участников
        this.broadcastToRoom(roomId, {
            type: 'user_left',
            clientId: clientId,
            username: username
        });
        
        // Если это был хост, выбираем нового
        if (wasHost && room.clients.size > 0) {
            const newHostId = Array.from(room.clients)[0];
            const newHost = this.clients.get(newHostId);
            room.hostId = newHostId;
            newHost.isHost = true;
            
            this.broadcastToRoom(roomId, {
                type: 'new_host',
                hostId: newHostId,
                username: newHost.username
            });
        }
        
        // Если комната пуста, удаляем её
        if (room.clients.size === 0) {
            this.roomCodes.delete(room.code);
            this.rooms.delete(roomId);
            console.log(`Комната ${room.code} удалена`);
        }
        
        console.log(`${username} покинул комнату`);
    }
    
    startGame(clientId) {
        const client = this.clients.get(clientId);
        if (!client || !client.roomId || !client.isHost) return;
        
        const room = this.rooms.get(client.roomId);
        if (!room || room.gameStarted) return;
        
        room.gameStarted = true;
        
        this.broadcastToRoom(room.id, {
            type: 'game_started',
            hostId: clientId
        });
        
        console.log(`Игра начата в комнате ${room.code}`);
    }
    
    endGame(clientId) {
        const client = this.clients.get(clientId);
        if (!client || !client.roomId || !client.isHost) return;
        
        const room = this.rooms.get(client.roomId);
        if (!room || !room.gameStarted) return;
        
        room.gameStarted = false;
        
        this.broadcastToRoom(room.id, {
            type: 'game_ended',
            hostId: clientId
        });
        
        console.log(`Игра закончена в комнате ${room.code}`);
    }
    
    sendMessage(clientId, content) {
        const client = this.clients.get(clientId);
        if (!client || !client.roomId || !content) return;
        
        const room = this.rooms.get(client.roomId);
        if (!room) return;
        
        const message = {
            id: uuidv4(),
            senderId: clientId,
            senderUsername: client.username,
            content: content.toString(),
            timestamp: Date.now(),
            type: 'public'
        };
        
        room.messages.push(message);
        if (room.messages.length > 100) {
            room.messages.shift();
        }
        
        this.broadcastToRoom(room.id, {
            type: 'message',
            message: message
        });
    }
    
    sendPrivateMessage(senderId, targetUsername, content) {
        const sender = this.clients.get(senderId);
        if (!sender || !content || !targetUsername) return;
        
        // Находим получателя по имени пользователя
        let receiverId = null;
        let receiver = null;
        
        for (const [id, client] of this.clients) {
            if (client.username === targetUsername && id !== senderId) {
                receiverId = id;
                receiver = client;
                break;
            }
        }
        
        if (!receiverId || !receiver) return;
        
        const message = {
            id: uuidv4(),
            senderId: senderId,
            senderUsername: sender.username,
            receiverId: receiverId,
            receiverUsername: receiver.username,
            content: content.toString(),
            timestamp: Date.now(),
            type: 'private'
        };
        
        // Отправляем отправителю
        sender.ws.send(JSON.stringify({
            type: 'private_message_sent',
            message: message
        }));
        
        // Отправляем получателю
        receiver.ws.send(JSON.stringify({
            type: 'private_message',
            message: message
        }));
    }
    
    sendRoomInfo(clientId) {
        const client = this.clients.get(clientId);
        if (!client || !client.roomId) return;
        
        const room = this.rooms.get(client.roomId);
        if (!room) return;
        
        const players = Array.from(room.clients).map(id => {
            const c = this.clients.get(id);
            return {
                id: id,
                username: c.username,
                isHost: c.isHost
            };
        });
        
        client.ws.send(JSON.stringify({
            type: 'room_info',
            roomCode: room.code,
            roomId: room.id,
            hostId: room.hostId,
            players: players,
            playerCount: room.clients.size,
            maxPlayers: room.maxPlayers,
            gameStarted: room.gameStarted
        }));
    }
    
    broadcastToRoom(roomId, message, excludeClientId = null) {
        const room = this.rooms.get(roomId);
        if (!room) return;
        
        room.clients.forEach(clientId => {
            if (clientId === excludeClientId) return;
            
            const client = this.clients.get(clientId);
            if (client && client.ws.readyState === WebSocket.OPEN) {
                client.ws.send(JSON.stringify(message));
            }
        });
    }
    
    handleDisconnect(clientId) {
        const client = this.clients.get(clientId);
        if (!client) return;
        
        console.log(`${client.username} отключился`);
        
        // Если клиент был в комнате, покидаем её
        if (client.roomId) {
            this.leaveRoom(clientId);
        }
        
        this.clients.delete(clientId);
    }
}

// Запуск сервера
const PORT = process.env.PORT || 8080;
new MultiplayerServer(PORT);