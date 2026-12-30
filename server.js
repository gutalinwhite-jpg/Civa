const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, transports: ['websocket', 'polling'] });
app.use(express.static('public'));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'civilizations-duel' }));
app.get('*', (_req, res) => res.sendFile(__dirname + '/public/index.html'));

const rooms = new Map();
const CARD_POOL = [
  { id:'wall10', name:'Укрепить стены', kind:'build', cost:1, text:'+10 к прочности стен', icon:'▰', effect:'wall', value:10 },
  { id:'wall20', name:'Каменная кладка', kind:'build', cost:2, text:'+20 к прочности стен', icon:'▥', effect:'wall', value:20 },
  { id:'repair', name:'Экстренный ремонт', kind:'defense', cost:2, text:'Восстановить 20 прочности замка', icon:'✚', effect:'repair', value:20 },
  { id:'infantry', name:'Рота солдат', kind:'army', cost:2, text:'20 здоровья · 5 урона за ход', icon:'♟', effect:'unit', unit:'Пехота', hp:20, damage:5 },
  { id:'tank', name:'Танк', kind:'army', cost:3, text:'5 здоровья · 10 урона за ход', icon:'▰', effect:'unit', unit:'Танк', hp:5, damage:10 },
  { id:'artillery', name:'Артиллерия', kind:'army', cost:4, text:'10 здоровья · 15 урона за ход', icon:'◉', effect:'unit', unit:'Артиллерия', hp:10, damage:15 },
  { id:'fighter', name:'Истребитель', kind:'air', cost:4, text:'8 здоровья · 10 урона за ход', icon:'✈', effect:'unit', unit:'Истребитель', hp:8, damage:10 },
  { id:'bomber', name:'Бомбардировка', kind:'tactic', cost:5, text:'Нанести 10 урона всем юнитам врага', icon:'✦', effect:'bomb', value:10 },
  { id:'storm', name:'Буря', kind:'tactic', cost:4, text:'Уничтожить все подразделения на поле', icon:'⚡', effect:'storm' },
  { id:'shield', name:'Энергетический щит', kind:'defense', cost:3, text:'Получить щит на 20 урона', icon:'⬡', effect:'shield', value:20 },
  { id:'science', name:'Научный прорыв', kind:'tech', cost:3, text:'+1 уровень развития', icon:'⌘', effect:'epoch', value:1 },
  { id:'mobilize', name:'Мобилизация', kind:'tactic', cost:3, text:'Позволяет сыграть ещё одну карту', icon:'⚑', effect:'extra' }
];
const CIVS = ['Россия','Франция'];
const clone = x => JSON.parse(JSON.stringify(x));
function drawCard(p) { const c = CARD_POOL[Math.floor(Math.random()*CARD_POOL.length)]; p.hand.push({ ...clone(c), uid: crypto.randomUUID() }); }
function makePlayer(socketId, name, civ) { const p = { socketId, name: String(name || 'Игрок').slice(0,20), civ, hp:100, wall:40, shield:0, epoch:1, energy:1, hand:[], units:[], deckLeft:40, extra:false, actionsUsed:0, hasStarted:false }; for(let i=0;i<3;i++) drawCard(p); return p; }
function publicState(room) { return { code:room.code, started:room.started, players:room.players.map((p,i)=>({ slot:i, name:p.name, civ:p.civ, hp:p.hp, wall:p.wall, shield:p.shield, epoch:p.epoch, energy:p.energy, handCount:p.hand.length, units:p.units, deckLeft:p.deckLeft })), turn:room.turn, round:room.round, log:room.log.slice(-12), winner:room.winner }; }
function sendState(room) { room.players.forEach((p,i)=>{ if(p.socketId) io.to(p.socketId).emit('game:state',{...publicState(room), you:i, hand:p.hand}); }); }
function log(room, text) { room.log.push(text); if(room.log.length>30) room.log.shift(); }
function beginTurn(room) {
  const p=room.players[room.turn], enemy=room.players[1-room.turn];
  if(p.hasStarted){ p.energy=Math.min(10,p.energy+1); p.deckLeft=Math.max(0,p.deckLeft-1); drawCard(p); } else { p.hasStarted=true; }
  p.actionsUsed=0; p.extra=false;
  for(const u of [...p.units]) {
    if(enemy.shield>0) { const absorbed=Math.min(enemy.shield,u.damage); enemy.shield-=absorbed; const rest=u.damage-absorbed; if(rest>0) damageFort(enemy,rest); }
    else damageFort(enemy,u.damage);
    log(room, `${p.civ}: ${u.name} наносит ${u.damage} урона.`);
  }
  if(enemy.hp<=0) room.winner=room.turn;
}
function damageFort(p, amount) { let left=amount; if(p.wall>0){const hit=Math.min(p.wall,left);p.wall-=hit;left-=hit;} if(left>0)p.hp=Math.max(0,p.hp-left); }
function nextTurn(room) { if(room.winner!==null)return; room.turn=1-room.turn; room.round++; beginTurn(room); }
function fail(socket,msg){socket.emit('game:error',msg);}

function playCard(room, idx, uid) {
  const p=room.players[idx], enemy=room.players[1-idx];
  const ci=p.hand.findIndex(c=>c.uid===uid); if(ci<0)return false;
  const card=p.hand[ci]; if(card.cost>p.energy)return false;
  if(card.effect==='epoch'&&p.epoch>=5)return false;
  if(card.effect==='extra'&&p.extra)return false;
  p.energy-=card.cost; p.hand.splice(ci,1); p.actionsUsed++;
  switch(card.effect){
    case 'wall': p.wall=Math.min(150,p.wall+card.value); log(room,`${p.civ}: укрепления усилены на ${card.value}.`); break;
    case 'repair': p.hp=Math.min(100,p.hp+card.value); log(room,`${p.civ}: замок отремонтирован.`); break;
    case 'unit': p.units.push({id:crypto.randomUUID(),name:card.unit,hp:card.hp,maxHp:card.hp,damage:card.damage}); log(room,`${p.civ}: размещено подразделение «${card.unit}».`); break;
    case 'bomb': enemy.units.forEach(u=>u.hp-=card.value); enemy.units=enemy.units.filter(u=>u.hp>0); log(room,`${p.civ}: бомбардировка нанесла урон подразделениям противника.`); break;
    case 'storm': p.units=[]; enemy.units=[]; log(room,'Буря уничтожила все подразделения на поле.'); break;
    case 'shield': p.shield=Math.min(60,p.shield+card.value); log(room,`${p.civ}: энергетический щит усилен.`); break;
    case 'epoch': p.epoch=Math.min(5,p.epoch+1); log(room,`${p.civ} перешла в эпоху ${p.epoch}.`); break;
    case 'extra': p.extra=true; log(room,`${p.civ}: мобилизация — можно сыграть ещё одну карту.`); break;
  }
  if(enemy.hp<=0)room.winner=idx;
  return true;
}
function botTurn(room) {
  if(!room.bot || room.turn!==1 || room.winner!==null)return;
  const bot=room.players[1];
  const act=()=>{
    if(room.turn!==1||room.winner!==null)return;
    const legal=bot.hand.filter(c=>c.cost<=bot.energy && !(c.effect==='epoch'&&bot.epoch>=5) && !(c.effect==='extra'&&bot.extra));
    if(bot.actionsUsed < (bot.extra?2:1) && legal.length){
      const score=c=>({unit:9,repair:bot.hp<75?12:2,wall:bot.wall<35?11:3,shield:bot.shield<20?7:2,bomb:room.players[0].units.length?10:1,storm:room.players[0].units.length>bot.units.length?8:1,epoch:bot.epoch<3?8:4,extra:5}[c.effect]||1) + Math.random()*2;
      legal.sort((a,b)=>score(b)-score(a));
      playCard(room,1,legal[0].uid); sendState(room);
      if(room.winner!==null)return;
      if(bot.actionsUsed < (bot.extra?2:1)) return setTimeout(act,850);
    }
    log(room,'Бот завершил ход.'); nextTurn(room); sendState(room);
  };
  setTimeout(act,900);
}

io.on('connection', socket => {
  socket.on('room:create', ({name,civ}={}) => {
    if(!CIVS.includes(civ)) return fail(socket,'Выберите Россию или Францию.');
    let code; do { code=Math.random().toString(36).slice(2,7).toUpperCase(); } while(rooms.has(code));
    const first=makePlayer(socket.id,name,civ); first.hasStarted=true;
    const room={code,players:[first],started:false,turn:0,round:1,log:['Комната создана. Ожидаем второго игрока.'],winner:null}; rooms.set(code,room); socket.join(code); socket.data.room=code; socket.data.slot=0;
    socket.emit('room:created',{code}); sendState(room);
  });
  socket.on('room:bot', ({name,civ}={}) => {
    if(!CIVS.includes(civ))return fail(socket,'Выберите Россию или Францию.');
    let code; do { code=Math.random().toString(36).slice(2,7).toUpperCase(); } while(rooms.has(code));
    const botCiv=civ==='Россия'?'Франция':'Россия';
    const human=makePlayer(socket.id,name,civ), bot=makePlayer(null,'Компьютер',botCiv);
    human.hasStarted=true;
    const room={code,players:[human,bot],started:true,bot:true,turn:0,round:1,log:['Вы начали дуэль против компьютерного соперника.'],winner:null};
    rooms.set(code,room);socket.join(code);socket.data.room=code;socket.data.slot=0;sendState(room);
  });
  socket.on('room:join', ({code,name,civ}={}) => {
    code=String(code||'').trim().toUpperCase(); const room=rooms.get(code);
    if(!room)return fail(socket,'Комната не найдена. Проверьте код.');
    if(room.players.length>=2)return fail(socket,'В этой комнате уже два игрока.');
    if(room.started)return fail(socket,'Матч уже начался.');
    if(!CIVS.includes(civ))return fail(socket,'Выберите Россию или Францию.');
    if(room.players[0].civ===civ)return fail(socket,'В этой демо-версии соперники выбирают разные цивилизации.');
    room.players.push(makePlayer(socket.id,name,civ)); room.started=true; socket.join(code); socket.data.room=code; socket.data.slot=1;
    log(room,'Оба государства готовы. Дуэль начинается!'); sendState(room);
  });
  socket.on('game:play', ({uid}={}) => {
    const room=rooms.get(socket.data.room); if(!room||!room.started)return fail(socket,'Матч ещё не начался.');
    const idx=socket.data.slot, p=room.players[idx];
    if(room.turn!==idx)return fail(socket,'Сейчас ход соперника.'); if(room.winner!==null)return;
    if(p.actionsUsed >= (p.extra ? 2 : 1)) return fail(socket,'В этом ходу лимит карт исчерпан. Используйте «Мобилизацию» для дополнительного действия.');
    const card=p.hand.find(c=>c.uid===uid); if(!card)return fail(socket,'Карта уже недоступна.');
    if(card.cost>p.energy)return fail(socket,'Недостаточно энергии.');
    if(card.effect==='epoch'&&p.epoch>=5)return fail(socket,'Достигнута максимальная эпоха.');
    if(card.effect==='extra'&&p.extra)return fail(socket,'Мобилизация уже использована в этом ходу.');
    playCard(room,idx,uid);sendState(room);
  });
  socket.on('game:endTurn',()=>{
    const room=rooms.get(socket.data.room); if(!room||!room.started)return;
    const idx=socket.data.slot; if(room.turn!==idx)return fail(socket,'Сейчас ход соперника.'); if(room.winner!==null)return;
    const p=room.players[idx]; p.extra=false; log(room,`${p.civ} завершила ход.`); nextTurn(room); sendState(room); if(room.bot)botTurn(room);
  });
  socket.on('game:rematch',()=>{
    const room=rooms.get(socket.data.room); if(!room||room.players.length!==2)return;
    room.players=room.players.map(p=>makePlayer(p.socketId,p.name,p.civ)); room.players[0].hasStarted=true; room.started=true;room.turn=0;room.round=1;room.winner=null;room.log=['Новая дуэль начинается!'];sendState(room);
  });
  socket.on('disconnect',()=>{
    const code=socket.data.room,room=rooms.get(code); if(!room)return;
    log(room,'Игрок отключился. Комната сохранится до перезапуска сервера.'); room.players.forEach(p=>io.to(p.socketId).emit('game:state',{...publicState(room),you:room.players.indexOf(p),hand:p.hand}));
  });
});
const PORT=process.env.PORT||3000; server.listen(PORT,'0.0.0.0',()=>console.log(`Civilizations Duel listening on ${PORT}`));
