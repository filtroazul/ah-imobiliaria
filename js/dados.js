// ============================================================================
// Camada de dados
// ----------------------------------------------------------------------------
// Uma única API pro resto do site. Por baixo existem TRÊS origens possíveis, e
// nenhuma tela precisa saber qual está ativa:
//
//   nuvem   config.js tem as chaves     -> Supabase. É o modo de publicação.
//   local   sem chaves, carteira cheia  -> IndexedDB deste navegador. É o que
//                                          o painel usa pra funcionar sem conta.
//   exemplo sem chaves, carteira vazia  -> js/demo.js, 9 imóveis de mentira,
//                                          só pra o site não abrir vazio.
//
// A ordem importa: assim que o corretor cadastrar o primeiro imóvel de verdade
// no painel, o modo "exemplo" morre sozinho e os imóveis de mentira somem sem
// ninguém precisar apagar nada.
// ============================================================================

import { CONFIG, configurado } from './config.js';
import { IMOVEIS_DEMO, BAIRROS_DEMO } from './demo.js';
import { ORIZON } from './orizon.js';
import * as local from './local.js';

const CDN_SUPABASE = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

// ⚠️ Guarda a PROMESSA, não o cliente pronto. Guardando o valor, três chamadas
// simultâneas (catálogo + destaques + painel, que é o caso real na abertura da
// página) passam todas pelo `if (_cliente)` enquanto ele ainda é null e criam
// três clientes. O sintoma no console é "Multiple GoTrueClient instances
// detected in the same browser context", e o risco não é cosmético: cada
// instância de auth mexe no mesmo token no localStorage e a sessão do corretor
// pode se perder no meio de um cadastro.
let _clientePromessa = null;

/** Cliente Supabase, carregado sob demanda. Null quando não configurado. */
export function cliente() {
  if (!configurado()) return Promise.resolve(null);
  if (!_clientePromessa) {
    _clientePromessa = import(CDN_SUPABASE).then(({ createClient }) =>
      createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey),
    );
  }
  return _clientePromessa;
}

export const MODO = { NUVEM: 'nuvem', LOCAL: 'local', EXEMPLO: 'exemplo' };

let _modo = null;

/**
 * Qual origem está valendo. Decidido uma vez por carregamento de página: o
 * catálogo consulta isso a cada filtro e não pode contar imóvel no banco toda
 * vez. Quem grava (o painel) chama esquecerModo() depois de salvar.
 */
export async function modoAtual() {
  if (_modo) return _modo;
  if (configurado()) return (_modo = MODO.NUVEM);

  try {
    _modo = (await local.contarImoveis()) > 0 ? MODO.LOCAL : MODO.EXEMPLO;
  } catch {
    // Banco local indisponível (aba anônima, cookies bloqueados). O site
    // continua de pé mostrando os exemplos; quem avisa é o painel.
    _modo = MODO.EXEMPLO;
  }
  return _modo;
}

export const esquecerModo = () => { _modo = null; };

/* ---- mídias do modo local -------------------------------------------------
   No Supabase as fotos vêm juntas na consulta. No IndexedDB elas moram em
   outra tabela, então cada imóvel precisa ser "hidratado" antes de virar
   cartão ou página. */

async function hidratar(imovel) {
  if (!imovel) return imovel;
  const midias = await local.midiasDe(imovel.id);

  const fotos = midias.filter((m) => m.tipo === 'foto');
  const videos = midias.filter((m) => m.tipo === 'video' || m.tipo === 'video-link');

  return {
    ...imovel,
    fotos: fotos.map(local.enderecoDe).filter(Boolean),
    capa: fotos.length ? local.enderecoDe(fotos[0]) : null,
    videos: videos.map((v) => ({
      tipo: v.tipo,
      url: local.enderecoDe(v),
      mime: v.mime,
      legenda: v.legenda,
    })).filter((v) => v.url),
    total_videos: videos.length,
  };
}

const PUBLICOS = ['disponivel', 'reservado'];

// ----------------------------------------------------------------------------
// Formatação
// ----------------------------------------------------------------------------

const _moeda = new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL', maximumFractionDigits: 0,
});

const _moedaCentavos = new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL', minimumFractionDigits: 2, maximumFractionDigits: 2,
});

export const moeda = (v) => (v == null ? '' :
  (Number.isInteger(Number(v)) ? _moeda : _moedaCentavos).format(v));

/** "R$ 848.000" para venda, "R$ 2.350/mês" para aluguel. */
export const precoRotulo = (imovel) => {
  if (!(Number(imovel.preco) > 0)) return 'Preço sob consulta';
  const valor = imovel.finalidade === 'aluguel'
    ? `${moeda(imovel.preco)}<span class="unidade">/mês</span>`
    : moeda(imovel.preco);
  // Os cadastros importados guardam a unidade e a data da tabela na descrição.
  const referencia = imovel.preco_referencia ||
    imovel.descricao?.includes('Valor de referência publicado pela construtora:');
  return referencia
    ? `<span class="preco-prefixo">Valor de referência</span>${valor}`
    : valor;
};

export const area = (v) => (v ? `${Number(v).toLocaleString('pt-BR')} m²` : null);

export const TIPOS = {
  casa: 'Casa', apartamento: 'Apartamento', terreno: 'Terreno',
  comercial: 'Comercial', rural: 'Rural',
};

/** Link de WhatsApp já com a mensagem escrita pro cliente só apertar enviar. */
export function linkWhatsApp(imovel) {
  const numero = CONFIG.contato.whatsapp;
  const texto = imovel
    ? `Olá! Vi o imóvel de código ${imovel.codigo} no site (${imovel.titulo}) e queria mais informações.`
    : 'Olá! Vim pelo site e queria falar com um corretor.';
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
}

// ----------------------------------------------------------------------------
// Consultas
// ----------------------------------------------------------------------------

const VAZIO = { itens: [], total: 0 };

const correspondeAosFiltros = (imovel, filtros) => {
  const { finalidade, tipo, bairro, cidade, precoMin, precoMax, quartosMin, busca } = filtros;
  if (finalidade && imovel.finalidade !== finalidade) return false;
  if (tipo && imovel.tipo !== tipo) return false;
  if (bairro && imovel.bairro !== bairro) return false;
  if (cidade && imovel.cidade !== cidade) return false;
  if (precoMin != null && imovel.preco < precoMin) return false;
  if (precoMax != null && imovel.preco > precoMax) return false;
  if (quartosMin != null && (imovel.quartos ?? 0) < quartosMin) return false;
  if (busca) {
    const alvo = `${imovel.titulo} ${imovel.bairro} ${imovel.cidade} ${imovel.descricao}`;
    if (!normalizar(alvo).includes(normalizar(busca))) return false;
  }
  return true;
};

const semDuplicarOrizon = (itens) =>
  itens.filter((i) => i.id !== ORIZON.id && String(i.codigo) !== String(ORIZON.codigo));

/**
 * Lista o catálogo com filtros.
 * @returns {Promise<{itens: Array, total: number}>}
 */
export async function listarImoveis(filtros = {}) {
  const {
    finalidade, tipo, bairro, cidade, precoMin, precoMax,
    quartosMin, busca, pagina = 0, porPagina = CONFIG.porPagina,
  } = filtros;

  const modo = await modoAtual();

  // ---- local e exemplo: filtra em memória -----------------------------------
  if (modo !== MODO.NUVEM) {
    const origem = modo === MODO.LOCAL
      ? (await local.listarImoveis()).filter((i) => PUBLICOS.includes(i.status))
      : IMOVEIS_DEMO;
    const fonte = [ORIZON, ...semDuplicarOrizon(origem)];

    let itens = fonte.filter((i) => correspondeAosFiltros(i, filtros));
    itens.sort((a, b) => Number(b.destaque) - Number(a.destaque) || a.preco - b.preco);

    const total = itens.length;
    const inicio = pagina * porPagina;
    const pagina_ = itens.slice(inicio, inicio + porPagina);

    // Só a página visível é hidratada: criar endereço de blob pra carteira
    // inteira a cada filtro é trabalho jogado fora.
    return {
      itens: modo === MODO.LOCAL
        ? await Promise.all(pagina_.map((i) => i.id === ORIZON.id ? i : hidratar(i)))
        : pagina_,
      total,
    };
  }

  // ---- Supabase ------------------------------------------------------------
  const sb = await cliente();
  let q = sb.from('catalogo').select('*', { count: 'exact' })
    .in('status', PUBLICOS);

  if (finalidade) q = q.eq('finalidade', finalidade);
  if (tipo) q = q.eq('tipo', tipo);
  if (bairro) q = q.eq('bairro', bairro);
  if (cidade) q = q.eq('cidade', cidade);
  if (precoMin != null) q = q.gte('preco', precoMin);
  if (precoMax != null) q = q.lte('preco', precoMax);
  if (quartosMin != null) q = q.gte('quartos', quartosMin);
  if (busca) q = q.or(`titulo.ilike.%${busca}%,bairro.ilike.%${busca}%`);

  const inicio = pagina * porPagina;
  q = q.order('destaque', { ascending: false })
       .order('criado_em', { ascending: false })
       .range(inicio, inicio + porPagina - 1);

  const { data, error, count } = await q;
  if (error) throw new Error(`Não consegui carregar os imóveis: ${error.message}`);
  const incluiOrizon = correspondeAosFiltros(ORIZON, filtros);
  const itensBanco = semDuplicarOrizon(data ?? []);
  return {
    itens: pagina === 0 && incluiOrizon ? [ORIZON, ...itensBanco] : itensBanco,
    total: (count ?? 0) + (incluiOrizon ? 1 : 0),
  };
}

/** Os imóveis marcados como destaque, pra vitrine da home. */
export async function listarDestaques(quantidade = 3) {
  const modo = await modoAtual();

  if (modo === MODO.EXEMPLO) {
    return [ORIZON, ...IMOVEIS_DEMO.filter((i) => i.destaque)].slice(0, quantidade);
  }

  if (modo === MODO.LOCAL) {
    const itens = (await local.listarImoveis())
      .filter((i) => i.destaque && PUBLICOS.includes(i.status))
      .slice(0, quantidade);
    return [ORIZON, ...await Promise.all(semDuplicarOrizon(itens).map(hidratar))]
      .slice(0, quantidade);
  }

  const sb = await cliente();
  const { data, error } = await sb.from('catalogo').select('*')
    .in('status', PUBLICOS)
    .eq('destaque', true)
    .order('criado_em', { ascending: false })
    .limit(Math.max(quantidade - 1, 0));

  if (error) throw new Error(`Não consegui carregar os destaques: ${error.message}`);
  return [ORIZON, ...semDuplicarOrizon(data ?? [])].slice(0, quantidade);
}

/** Um imóvel completo, com todas as fotos, pela página de detalhe. */
export async function obterImovel(codigo) {
  if (String(codigo).toUpperCase() === String(ORIZON.codigo)) return ORIZON;

  const modo = await modoAtual();

  if (modo === MODO.EXEMPLO) {
    return IMOVEIS_DEMO.find((i) => i.codigo === Number(codigo)) ?? null;
  }

  if (modo === MODO.LOCAL) {
    const achado = await local.obterImovelPorCodigo(codigo);
    if (!achado || !PUBLICOS.includes(achado.status)) return null;
    const cheio = await hidratar(achado);
    if (!cheio.mostrar_endereco) { cheio.logradouro = null; cheio.numero = null; }
    return cheio;
  }

  const sb = await cliente();
  const { data, error } = await sb.from('imoveis')
    .select('*, fotos(url, ordem, legenda), videos(url, tipo, ordem, legenda)')
    .eq('codigo', Number(codigo))
    .in('status', PUBLICOS)
    .maybeSingle();

  if (error) throw new Error(`Não consegui carregar o imóvel: ${error.message}`);
  if (!data) return null;

  data.fotos = (data.fotos ?? []).sort((a, b) => a.ordem - b.ordem).map((f) => f.url);
  data.capa = data.fotos[0] ?? null;
  data.videos = (data.videos ?? []).sort((a, b) => a.ordem - b.ordem);
  if (!data.mostrar_endereco) { data.logradouro = null; data.numero = null; }
  return data;
}

/** Metadados leves, sem baixar fotos, agrupados por cidade e bairro. */
export async function listarLocalizacoes() {
  const modo = await modoAtual();
  let itens;
  if (modo === MODO.EXEMPLO) itens = IMOVEIS_DEMO;
  else if (modo === MODO.LOCAL) itens = (await local.listarImoveis()).filter(i => PUBLICOS.includes(i.status));
  else {
    const sb = await cliente();
    itens = [];
    // Pagina para não truncar carteiras maiores no limite padrão do banco.
    for (let inicio = 0; ; inicio += 1000) {
      const { data, error } = await sb.from('catalogo').select('id,codigo,cidade,bairro')
        .in('status', PUBLICOS).order('id').range(inicio, inicio + 999);
      if (error) throw new Error('Não foi possível carregar as localizações.');
      itens.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
  }
  const grupos = new Map();
  for (const item of [ORIZON, ...semDuplicarOrizon(itens)]) {
    if (!item.cidade || !item.bairro) continue;
    const chave = JSON.stringify([item.cidade, item.bairro]);
    const grupo = grupos.get(chave) ?? { cidade: item.cidade, bairro: item.bairro, total: 0 };
    grupo.total++;
    grupos.set(chave, grupo);
  }
  const comparar = new Intl.Collator('pt-BR', { sensitivity: 'base' }).compare;
  return [...grupos.values()].sort((a, b) => comparar(a.cidade, b.cidade) || comparar(a.bairro, b.bairro));
}

/** Bairros que realmente têm imóvel publicado, pra montar o select do filtro. */
export async function listarBairros() {
  const modo = await modoAtual();

  if (modo === MODO.EXEMPLO) return ordenarBairros([...BAIRROS_DEMO, ORIZON.bairro]);

  if (modo === MODO.LOCAL) {
    const itens = (await local.listarImoveis()).filter((i) => PUBLICOS.includes(i.status));
    return ordenarBairros([...itens.map((i) => i.bairro), ORIZON.bairro]);
  }

  const sb = await cliente();
  const { data, error } = await sb.from('catalogo').select('bairro').in('status', PUBLICOS);
  if (error) return [];
  return ordenarBairros([...data.map((r) => r.bairro), ORIZON.bairro]);
}

const ordenarBairros = (lista) =>
  [...new Set(lista.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));

/**
 * Grava um lead. Passa pela RPC registrar_lead, que é a única porta de entrada
 * que o visitante anônimo tem. Ele grava mas não lê nada da base de leads.
 */
export async function registrarLead({ nome, telefone, mensagem, email, imovelId, origem = 'site' }) {
  if (!configurado()) {
    // Sem Supabase o contato cai no banco local e aparece na aba "Contatos
    // recebidos" do painel. Vale só neste navegador — mas é melhor que o que
    // havia antes, que era fingir sucesso e jogar o contato fora.
    try {
      const lead = await local.salvarLead({
        nome, telefone, mensagem: mensagem ?? null, email: email ?? null,
        imovel_id: imovelId ?? null, origem,
      });
      return { id: lead.id, local: true };
    } catch {
      // Banco local fora do ar não pode fazer o visitante achar que falhou:
      // o WhatsApp continua ali do lado e é por ele que o negócio acontece.
      return { id: null, local: true, perdido: true };
    }
  }

  const sb = await cliente();
  const { data, error } = await sb.rpc('registrar_lead', {
    p_nome: nome,
    p_telefone: telefone,
    p_mensagem: mensagem ?? null,
    p_email: email ?? null,
    p_imovel_id: imovelId ?? null,
    p_origem: origem,
  });

  if (error) throw new Error(error.message);
  return { id: data };
}

// ----------------------------------------------------------------------------

const normalizar = (s) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/gu, '').toLowerCase();

export { normalizar };
