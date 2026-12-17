const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Cambia esta contraseña en Render: Environment > ADMIN_PASSWORD
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'cambiame';

const state = { color: '#000000', closed: false };
const btConnected = new Set(); // sockets con lightstick conectado

// /admin y /diagnostico sirven admin.html y diagnostico.html
app.use(express.static('public', { extensions: ['html'] }));

// Máx. ~10 colores/seg hacia las armys; si llegan más rápido, se manda solo el último
let lastSent = 0, pendingColor = null, colorTimer = null;
function broadcastColor(color) {
  state.color = color;
  const wait = 100 - (Date.now() - lastSent);
  if (wait <= 0) { lastSent = Date.now(); io.to('armys').emit('color', color); return; }
  pendingColor = color;
  if (!colorTimer) colorTimer = setTimeout(() => {
    colorTimer = null;
    if (pendingColor) { lastSent = Date.now(); io.to('armys').emit('color', pendingColor); pendingColor = null; }
  }, wait);
}
function cancelPending() { clearTimeout(colorTimer); colorTimer = null; pendingColor = null; }

const counts = () => ({
  armys: io.sockets.adapter.rooms.get('armys')?.size || 0,
  lightsticks: btConnected.size,
});
const pushCounts = () => io.to('admins').emit('counts', counts());

io.on('connection', (socket) => {
  socket.on('join-army', () => {
    socket.join('armys');
    socket.emit('state', state);
    pushCounts();
  });

  socket.on('bt-status', (ok) => {
    ok === true ? btConnected.add(socket.id) : btConnected.delete(socket.id);
    pushCounts();
  });

  socket.on('admin-login', (password, cb) => {
    if (password !== ADMIN_PASSWORD) return cb?.(false);
    socket.data.admin = true;
    socket.join('admins');
    cb?.(true);
    socket.emit('state', state);
    pushCounts();
  });

  socket.on('set-color', (color) => {
    if (!socket.data.admin || !/^#[0-9a-f]{6}$/i.test(color)) return;
    broadcastColor(color);
  });

  socket.on('close-session', () => {
    if (!socket.data.admin) return;
    cancelPending();
    state.closed = true;
    state.color = '#000000';
    io.to('armys').emit('color', '#000000');
    io.to('armys').emit('closed');
    io.to('admins').emit('state', state);
  });

  socket.on('open-session', () => {
    if (!socket.data.admin) return;
    state.closed = false;
    io.to('armys').emit('reopened');
    io.to('admins').emit('state', state);
  });

  socket.on('disconnect', () => {
    btConnected.delete(socket.id);
    setTimeout(pushCounts, 0);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Servidor en http://localhost:${PORT}`));
