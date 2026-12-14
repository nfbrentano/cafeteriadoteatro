/**
 * CAF-000134 (RF08 / CA10): Fila serializada de anúncios por voz (SpeechSynthesis)
 * - Enfileira anúncios em ordem de chegada sem chamar speechSynthesis.cancel() entre eles.
 * - Limita o tamanho da fila (padrão: 5), descartando os mais antigos com aviso em log.
 */

export class FilaVoz {
  constructor(options = {}) {
    this.maxFila = Number(options.maxFila) > 0 ? Number(options.maxFila) : 5;
    this.delayInicialMs = Number.isFinite(options.delayInicialMs) ? Math.max(0, Number(options.delayInicialMs)) : 300;
    this.timeoutFalaMs = Number(options.timeoutFalaMs) > 0 ? Number(options.timeoutFalaMs) : 15000;
    this.lang = options.lang || 'pt-BR';
    this.rate = Number(options.rate) || 1.0;
    this.pitch = Number(options.pitch) || 1.05;
    this.getSpeechSynthesis = options.getSpeechSynthesis || (() => (typeof window !== 'undefined' ? window.speechSynthesis : null));
    this.createUtterance = options.createUtterance || ((texto) => {
      if (typeof SpeechSynthesisUtterance !== 'undefined') {
        return new SpeechSynthesisUtterance(texto);
      }
      if (typeof window !== 'undefined' && typeof window.SpeechSynthesisUtterance === 'function') {
        return new window.SpeechSynthesisUtterance(texto);
      }
      return null;
    });
    this.isHabilitado = typeof options.isHabilitado === 'function' ? options.isHabilitado : () => true;
    this.logger = options.logger || console;

    this.fila = [];
    this.falando = false;
    this.timerInicio = null;
    this.timerFallback = null;
  }

  get tamanhoFila() {
    return this.fila.length;
  }

  get estaFalando() {
    return this.falando;
  }

  enfileirar(texto) {
    const msg = String(texto || '').trim();
    if (!msg) return false;
    if (!this.isHabilitado()) return false;

    const synth = this.getSpeechSynthesis();
    if (!synth || typeof synth.speak !== 'function') return false;

    this.fila.push(msg);

    while (this.fila.length > this.maxFila) {
      const descartado = this.fila.shift();
      this.logger.warn(
        `[FilaVoz] Limite da fila atingido (${this.maxFila}). Descartando anúncio mais antigo:`,
        descartado
      );
    }

    if (!this.falando && !this.timerInicio) {
      if (this.delayInicialMs <= 0) {
        this.processarProximo();
      } else {
        this.timerInicio = setTimeout(() => {
          this.timerInicio = null;
          this.processarProximo();
        }, this.delayInicialMs);
      }
    }
    return true;
  }

  processarProximo() {
    if (this.falando) return;
    if (this.fila.length === 0) return;

    if (!this.isHabilitado()) {
      this.fila.length = 0;
      return;
    }

    const synth = this.getSpeechSynthesis();
    if (!synth || typeof synth.speak !== 'function') {
      this.fila.length = 0;
      return;
    }

    const texto = this.fila.shift();
    const utterance = this.createUtterance(texto);
    if (!utterance) {
      this.processarProximo();
      return;
    }

    utterance.lang = this.lang;
    utterance.rate = this.rate;
    utterance.pitch = this.pitch;

    try {
      const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
      const ptVoice = Array.isArray(voices)
        ? voices.find(v => v && v.lang && (v.lang === 'pt-BR' || String(v.lang).startsWith('pt')))
        : null;
      if (ptVoice) {
        utterance.voice = ptVoice;
      }
    } catch (_) {
      // Ignora erro ao listar vozes
    }

    this.falando = true;
    let finalizado = false;

    const concluir = () => {
      if (finalizado) return;
      finalizado = true;
      if (this.timerFallback) {
        clearTimeout(this.timerFallback);
        this.timerFallback = null;
      }
      this.falando = false;
      this.processarProximo();
    };

    utterance.onend = concluir;
    utterance.onerror = concluir;

    this.timerFallback = setTimeout(concluir, this.timeoutFalaMs);

    try {
      synth.speak(utterance);
    } catch (err) {
      this.logger.warn('[FilaVoz] Erro ao falar anúncio:', err);
      concluir();
    }
  }

  limpar() {
    if (this.timerInicio) {
      clearTimeout(this.timerInicio);
      this.timerInicio = null;
    }
    if (this.timerFallback) {
      clearTimeout(this.timerFallback);
      this.timerFallback = null;
    }
    this.fila.length = 0;
    this.falando = false;
  }
}

export function criarFilaVoz(options = {}) {
  return new FilaVoz(options);
}

if (typeof window !== 'undefined') {
  window.CafeteriaFilaVoz = {
    FilaVoz,
    criarFilaVoz
  };
}

export default {
  FilaVoz,
  criarFilaVoz
};
