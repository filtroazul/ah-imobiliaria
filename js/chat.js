// Atendimento do site com historico no mesmo CRM dos outros canais.
import { CONFIG } from './config.js';

const BASE = String(CONFIG.automacao?.backendUrl || '').replace(/\/$/, '');

function sessao() {
  try {
    const atual = sessionStorage.getItem('ah-chat-id');
    if (atual) return atual;
    const novo = crypto.randomUUID();
    sessionStorage.setItem('ah-chat-id', novo);
    return novo;
  } catch { return crypto.randomUUID(); }
}

export function ligarChat() {
  const id = sessao();
  const botao = document.createElement('button');
  botao.className = 'chat-btn';
  botao.id = 'chat-btn';
  botao.type = 'button';
  botao.setAttribute('aria-label', 'Abrir o atendimento por chat');
  botao.setAttribute('aria-expanded', 'false');
  botao.innerHTML = '<i class="ph ph-chat-circle-dots" aria-hidden="true"></i>';
  const balao = document.createElement('p');
  balao.className = 'chat-balao';
  balao.textContent = 'Procurando casa ou terreno? Me conta o que você quer';
  balao.setAttribute('aria-hidden', 'true');
  const painel = document.createElement('section');
  painel.className = 'chat-painel';
  painel.id = 'chat-painel';
  painel.hidden = true;
  painel.setAttribute('aria-label', 'Atendimento Ah Imobiliária');
  painel.innerHTML = [
    '<div class="chat-painel__topo"><span class="chat-painel__titulo">Atendimento Ah Imobiliária</span>',
    '<button class="chat-painel__x" type="button" aria-label="Fechar o atendimento"><i class="ph ph-x" aria-hidden="true"></i></button></div>',
    '<div class="chat-painel__mensagens" role="log" aria-live="polite"></div>',
    '<div class="chat-painel__contato"><button class="chat-painel__contato-abrir" type="button">Quero falar com um corretor</button>',
    '<form class="chat-painel__contato-form" hidden><label>Seu nome<input name="nome" autocomplete="name" maxlength="120" required></label>',
    '<label>WhatsApp com DDD<input name="telefone" type="tel" autocomplete="tel" inputmode="tel" required></label>',
    '<button type="submit">Enviar contato</button></form></div>',
    '<form class="chat-painel__form"><label class="sr-only" for="chat-mensagem">Sua mensagem</label>',
    '<textarea id="chat-mensagem" rows="2" maxlength="1500" placeholder="Escreva sua mensagem..." required></textarea>',
    '<button type="submit" aria-label="Enviar mensagem"><i class="ph ph-paper-plane-tilt" aria-hidden="true"></i></button></form>',
    '<p class="chat-painel__aviso" role="status" hidden></p>',
  ].join('');
  botao.setAttribute('aria-controls', painel.id);
  const lista = painel.querySelector('.chat-painel__mensagens');
  const campo = painel.querySelector('#chat-mensagem');
  const forma = painel.querySelector('.chat-painel__form');
  const contato = painel.querySelector('.chat-painel__contato-form');
  const aviso = painel.querySelector('.chat-painel__aviso');
  let enviando = false;
  let historico = [];
  try { historico = JSON.parse(sessionStorage.getItem('ah-chat-historico') || '[]'); } catch { /* sessao nova */ }
  if (!Array.isArray(historico)) historico = [];
  historico = historico.slice(-30).filter((item) => ['cliente', 'ia'].includes(item.papel) && typeof item.texto === 'string');

  function mensagem(papel, texto, guardar = true) {
    const item = document.createElement('p');
    item.className = 'chat-painel__mensagem chat-painel__mensagem--' + papel;
    let fim = 0;
    for (const match of texto.matchAll(/https?:\/\/[^\s<>()]+/g)) {
      item.append(document.createTextNode(texto.slice(fim, match.index)));
      const link = document.createElement('a');
      link.href = match[0];
      link.textContent = match[0];
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      item.append(link);
      fim = match.index + match[0].length;
    }
    item.append(document.createTextNode(texto.slice(fim)));
    lista.appendChild(item);
    lista.scrollTop = lista.scrollHeight;
    if (guardar) {
      historico.push({ papel, texto });
      historico = historico.slice(-30);
      try { sessionStorage.setItem('ah-chat-historico', JSON.stringify(historico)); } catch { /* sem armazenamento */ }
    }
    return item;
  }
  if (historico.length) historico.forEach((item) => mensagem(item.papel, item.texto, false));
  else mensagem('ia', 'Olá! Ajudo você a encontrar casas e terrenos à venda. O que procura?', false);

  async function enviar(texto, dadosContato = {}) {
    if (enviando || !texto.trim()) return;
    enviando = true;
    aviso.hidden = true;
    campo.disabled = true;
    forma.querySelector('button').disabled = true;
    mensagem('cliente', texto);
    const espera = mensagem('ia', 'Um instante...', false);
    try {
      if (!BASE) throw new Error('Atendimento indisponível.');
      const resposta = await fetch(BASE + '/site/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': 'true' },
        body: JSON.stringify({ sessao: id, mensagem_id: crypto.randomUUID(), mensagem: texto, ...dadosContato }),
      });
      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok) throw new Error(corpo.error || 'Não consegui responder agora.');
      espera.remove();
      mensagem('ia', String(corpo.resposta || 'Não consegui responder agora.'));
      if (dadosContato.telefone) {
        contato.hidden = true;
        painel.querySelector('.chat-painel__contato-abrir').hidden = true;
      }
    } catch (erro) {
      espera.remove();
      aviso.textContent = erro.message + ' Você também pode usar o botão do WhatsApp.';
      aviso.hidden = false;
    } finally {
      enviando = false;
      campo.disabled = false;
      forma.querySelector('button').disabled = false;
      campo.focus();
    }
  }

  forma.addEventListener('submit', (evento) => {
    evento.preventDefault();
    const texto = campo.value.trim();
    if (!texto || enviando) return;
    campo.value = '';
    enviar(texto);
  });
  campo.addEventListener('keydown', (evento) => {
    if (evento.key === 'Enter' && !evento.shiftKey) { evento.preventDefault(); forma.requestSubmit(); }
  });
  painel.querySelector('.chat-painel__contato-abrir').addEventListener('click', () => {
    contato.hidden = !contato.hidden;
    if (!contato.hidden) contato.querySelector('input').focus();
  });
  contato.addEventListener('submit', (evento) => {
    evento.preventDefault();
    if (enviando) return;
    const nome = contato.elements.nome.value.trim();
    const telefone = contato.elements.telefone.value.replace(/\D/g, '');
    if (nome.length < 2 || telefone.length < 10 || telefone.length > 13) {
      aviso.textContent = 'Confira seu nome e o WhatsApp com DDD.';
      aviso.hidden = false;
      return;
    }
    enviar('Gostaria que o corretor entrasse em contato comigo.', { nome, telefone });
  });
  const fechar = () => {
    painel.hidden = true;
    botao.setAttribute('aria-expanded', 'false');
    botao.innerHTML = '<i class="ph ph-chat-circle-dots" aria-hidden="true"></i>';
  };
  const abrir = () => {
    painel.hidden = false;
    balao.classList.remove('mostra');
    botao.setAttribute('aria-expanded', 'true');
    botao.innerHTML = '<i class="ph ph-x" aria-hidden="true"></i>';
    campo.focus();
  };
  botao.addEventListener('click', () => (painel.hidden ? abrir() : fechar()));
  painel.querySelector('.chat-painel__x').addEventListener('click', fechar);
  document.addEventListener('keydown', (evento) => {
    if (evento.key === 'Escape' && !painel.hidden) { fechar(); botao.focus(); }
  });
  document.body.append(painel, balao, botao);
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    setTimeout(() => { if (painel.hidden) balao.classList.add('mostra'); }, 5000);
    setTimeout(() => balao.classList.remove('mostra'), 14000);
  }
}
