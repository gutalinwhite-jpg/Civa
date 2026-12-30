const socket=io();
const $=id=>document.getElementById(id);
let selectedCiv='Россия', game=null, selectedUid=null, you=0, toastTimer;
const flags={'Россия':'🇷🇺','Франция':'🇫🇷'};
const eras=['','ПОСЕЛЕНИЕ','ГОРОД','ИНДУСТРИАЛЬНАЯ ЭПОХА','ТЕХНОЛОГИЧЕСКАЯ ЭПОХА','КОСМИЧЕСКАЯ ЭПОХА'];
const names={build:'Строительство',defense:'Оборона',army:'Армия',air:'Авиация',tactic:'Тактика',tech:'Развитие'};
function show(id){['lobby','waiting','game'].forEach(x=>$(x).classList.toggle('hidden',x!==id));}
function toast(msg){$('toast').textContent=msg;$('toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.add('hidden'),2600);}
function civ(){return selectedCiv;}
document.querySelectorAll('.civ-choice').forEach(btn=>btn.addEventListener('click',()=>{selectedCiv=btn.dataset.civ;document.querySelectorAll('.civ-choice').forEach(b=>b.classList.toggle('selected',b===btn));}));
$('createBtn').onclick=()=>socket.emit('room:create',{name:$('playerName').value.trim()||'Игрок',civ:civ()});
$('botBtn').onclick=()=>socket.emit('room:bot',{name:$('playerName').value.trim()||'Игрок',civ:civ()});
$('joinBtn').onclick=()=>{const code=$('roomCode').value.trim().toUpperCase();if(code.length!==5)return toast('Введите пятизначный код комнаты.');socket.emit('room:join',{code,name:$('playerName').value.trim()||'Игрок',civ:civ()});};
$('copyBtn').onclick=async()=>{try{await navigator.clipboard.writeText($('createdCode').textContent);toast('Код скопирован. Отправьте его сопернику.');}catch{toast('Удерживайте код, чтобы скопировать его.');}};
$('backBtn').onclick=()=>show('lobby');$('leaveBtn').onclick=()=>{if(confirm('Вернуться в главное меню?'))location.reload();};
$('endTurn').onclick=()=>socket.emit('game:endTurn');$('rematchBtn').onclick=()=>socket.emit('game:rematch');
socket.on('connect',()=>{$('connection').classList.add('online');$('connection').querySelector('span').textContent='Сервер подключён';});
socket.on('disconnect',()=>{$('connection').classList.remove('online');$('connection').querySelector('span').textContent='Нет соединения';});
socket.on('room:created',({code})=>{ $('createdCode').textContent=code;show('waiting'); });
socket.on('game:error',msg=>toast(msg));
socket.on('game:state',state=>{game=state;you=state.you;if(!state.started){show('waiting');return;}show('game');render();});
function bar(id,value,max){$(id).style.width=Math.max(0,Math.min(100,value/max*100))+'%';}
function render(){if(!game)return;const own=game.players[you],enemy=game.players[1-you],myTurn=game.turn===you&&!game.winner;
$('roundLabel').textContent='РАУНД '+game.round;$('turnPill').textContent=game.winner!==null?'МАТЧ ЗАВЕРШЁН':myTurn?'ВАШ ХОД':enemy.name==='Компьютер'?'ХОД БОТА':'ХОД СОПЕРНИКА';$('turnPill').classList.toggle('active',myTurn);
$('ownFlag').textContent=flags[own.civ];$('ownName').textContent=own.civ;$('ownEra').textContent=`ЭПОХА ${own.epoch} · ${eras[own.epoch]}`;$('enemyFlag').textContent=flags[enemy.civ];$('enemyName').textContent=enemy.name==='Компьютер'?'Бот · '+enemy.civ:enemy.civ;$('enemyEra').textContent=`ЭПОХА ${enemy.epoch} · ${eras[enemy.epoch]}`;
[['ownHp',own.hp],['ownWall',own.wall],['ownShield',own.shield],['enemyHp',enemy.hp],['enemyWall',enemy.wall],['enemyShield',enemy.shield]].forEach(([id,v])=>$(id).textContent=v);
bar('ownHpBar',own.hp,100);bar('ownWallBar',own.wall,150);bar('enemyHpBar',enemy.hp,100);bar('enemyWallBar',enemy.wall,150);
$('ownUnits').innerHTML=unitHtml(own.units);$('enemyUnits').innerHTML=unitHtml(enemy.units);
$('energy').textContent=own.energy+' / 10';$('deckLeft').textContent=own.deckLeft;$('handCount').textContent=own.hand.length;
$('hand').innerHTML='';own.hand.forEach(card=>{const b=document.createElement('button');b.className='card'+(card.cost>own.energy?' disabled':'')+(selectedUid===card.uid?' selected':'');b.innerHTML=`<div class="card-top"><span class="card-icon">${card.icon}</span><span class="card-cost">⚡ ${card.cost}</span></div><b class="card-name"></b><span class="card-text"></span><span class="card-kind">${names[card.kind]||card.kind}</span>`;b.querySelector('.card-name').textContent=card.name;b.querySelector('.card-text').textContent=card.text;b.disabled=!myTurn||card.cost>own.energy;b.onclick=()=>{selectedUid=card.uid;socket.emit('game:play',{uid:card.uid});};$('hand').appendChild(b);});
$('actionHint').textContent=myTurn?'Ваш ход — выберите действие':enemy.name==='Компьютер'?'Бот принимает решение…':'Ожидайте ход соперника';$('endTurn').disabled=!myTurn;$('statusMessage').textContent=myTurn?'Разыграйте доступную карту или завершите ход.':enemy.name==='Компьютер'?'Компьютер выбирает стратегию…':'Соперник принимает решение…';$('logItems').innerHTML=game.log.slice().reverse().map(x=>`<div class="log-item">${escapeHtml(x)}</div>`).join('');
if(game.winner!==null){$('winner').classList.remove('hidden');const won=game.winner===you;$('winnerTitle').textContent=won?'Победа!':'Поражение';$('winnerText').textContent=won?`Цивилизация «${own.civ}» одержала победу.`:`Цивилизация «${enemy.civ}» победила в этой дуэли.`;}else $('winner').classList.add('hidden');
}
function unitHtml(units){return units.map(u=>`<span class="unit-chip">${escapeHtml(u.name)} · <b>${u.hp}/${u.maxHp}</b> HP · ⚔ ${u.damage}</span>`).join('');}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
