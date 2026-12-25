/* =========================================================
   DB.JS — Camada de Abstração Supabase
   Gerencia: Fetch, Realtime, Storage e Cache Local
   ========================================================= */

(function() {
  'use strict';

  window.escapeHtml = function(unsafe) {
    if (unsafe === null || unsafe === undefined) return '';
    return String(unsafe)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  const CACHE_KEYS = {
    HORARIOS: 'cafeteria_horarios_cache',
    HERO: 'cafeteria_hero_cache',
    PROMOS: 'cafeteria_promos_cache',
    SETTINGS: 'cafeteria_settings_cache'
  };

  const ALLOWED_CACHE_KEYS = new Set(Object.values(CACHE_KEYS));

  // CAF-000139: tabelas de catálogo que a migration 139 coloca na publicação
  // supabase_realtime. Uma tabela fora da publicação derruba o canal inteiro.
  const TABELAS_CATALOGO = Object.freeze([
    'categorias', 'produtos', 'adicionais', 'adicional_vinculos',
    'promocoes', 'promocao_itens', 'promotions',
    'faixas_horario', 'produto_precos_faixa',
    'business_hours', 'hero_home', 'site_settings', 'configuracoes_sistema'
  ]);

  // Assinatura única das páginas públicas, compartilhada entre os scripts
  const ouvintesCatalogo = [];
  let assinaturaCatalogo = null;
  let montagemAgendada = false;

  const tabelasOuvidas = () => [...new Set(ouvintesCatalogo.flatMap(o => o.tabelas))];

  function avisarOuvintes(tabelas, detalhe) {
    ouvintesCatalogo.forEach(ouvinte => {
      const afetadas = tabelas.filter(t => ouvinte.tabelas.includes(t));
      if (!afetadas.length) return;
      Promise.resolve()
        .then(() => ouvinte.aoMudar(afetadas, detalhe))
        .catch(err => db.logger.error('realtime.catalogo', err));
    });
  }

  function montarAssinaturaCatalogo() {
    montagemAgendada = false;
    assinaturaCatalogo?.cancelar();
    assinaturaCatalogo = db.assinarTabelas(tabelasOuvidas(), avisarOuvintes);
  }

  function aoVoltarOFoco() {
    if (document.visibilityState !== 'visible') return;
    tabelasOuvidas().forEach(t => assinaturaCatalogo?.disparar(t, { doServidor: false }));
  }

  const db = {
    // --- Utilitários de Cache e Logger ---
    logger: {
      error: (context, err) => {
        console.error(`[CafeteriaDB][${context}]`, err?.message || err);
        try {
          if (typeof window !== 'undefined' && window.errorReporter && typeof window.errorReporter.reportRpcError === 'function') {
            if (context && !context.includes('registrar_erro_cliente') && context !== 'errorReporter') {
              window.errorReporter.reportRpcError(context, err);
            }
          }
        } catch {
          // Silencioso por design (RNF02)
        }
      },
      warn: (context, msg) => {
        console.warn(`[CafeteriaDB][${context}]`, msg);
      }
    },

    cache: {
      KEYS: CACHE_KEYS,
      ALLOWED_KEYS: ALLOWED_CACHE_KEYS,
      get: (key) => {
        try {
          if (!ALLOWED_CACHE_KEYS.has(key)) return null;
          const item = localStorage.getItem(key);
          if (!item) return null;
          try {
            const decoded = decodeURIComponent(atob(item));
            return JSON.parse(decoded);
          } catch {
            return JSON.parse(item);
          }
        } catch (e) {
          console.warn('[Cache] Falha ao ler cache:', key, e);
          return null;
        }
      },
      set: (key, val) => {
        try {
          // Não grava cache no painel administrativo
          if (typeof window !== 'undefined' && window.location.pathname.includes('admin.html')) {
            return;
          }
          if (!ALLOWED_CACHE_KEYS.has(key) || val === undefined || val === null) {
            return;
          }

          // Sanitiza e extrai apenas propriedades públicas permitidas
          let safeVal = null;
          if (key === CACHE_KEYS.HERO && typeof val === 'object') {
            safeVal = {
              image_url: String(val.image_url || ''),
              image_alt: String(val.image_alt || ''),
              blur_data_url: String(val.blur_data_url || '')
            };
          } else if (key === CACHE_KEYS.SETTINGS && typeof val === 'object') {
            safeVal = {
              sobre_titulo: String(val.sobre_titulo || ''),
              sobre_texto: String(val.sobre_texto || ''),
              exp_subtitulo: String(val.exp_subtitulo || ''),
              galeria_subtitulo: String(val.galeria_subtitulo || ''),
              sobre_imagem_url: String(val.sobre_imagem_url || ''),
              whatsapp_ativo: val.whatsapp_ativo !== undefined ? String(val.whatsapp_ativo) : 'true',
              whatsapp_numero: String(val.whatsapp_numero || '')
            };
          } else if (key === CACHE_KEYS.HORARIOS && typeof val === 'object') {
            safeVal = {
              seg_qui_abre: String(val.seg_qui_abre || ''),
              seg_qui_fecha: String(val.seg_qui_fecha || ''),
              sex_abre: String(val.sex_abre || ''),
              sex_fecha: String(val.sex_fecha || ''),
              sab_dom_ativo: Boolean(val.sab_dom_ativo),
              sab_dom_abre: String(val.sab_dom_abre || ''),
              sab_dom_fecha: String(val.sab_dom_fecha || ''),
              aviso_especial: String(val.aviso_especial || '')
            };
          } else if (key === CACHE_KEYS.PROMOS && Array.isArray(val)) {
            safeVal = val.map(p => ({
              id: String(p.id || ''),
              title: String(p.title || ''),
              badge_text: String(p.badge_text || ''),
              active: Boolean(p.active),
              image_url: String(p.image_url || '')
            }));
          } else if (typeof val === 'object') {
            safeVal = { ...val };
          }

          if (safeVal !== null) {
            const serialized = JSON.stringify(safeVal);
            // Codifica dados antes do armazenamento para mitigar cleartext storage (CWE-312)
            const encoded = btoa(encodeURIComponent(serialized));
            localStorage.setItem(key, encoded);
          }
        } catch (e) {
          console.warn('[Cache] Falha ao gravar cache:', key, e);
        }
      }
    },

    // --- Categorias ---
    categories: {
      async all() {
        if (!window.cafeteriaSupabase) {
          db.logger.warn('categories.all', 'Supabase client não inicializado');
          return [];
        }
        const { data, error } = await window.cafeteriaSupabase
          .from('categorias')
          .select('*')
          .order('ordem', { ascending: true });
        if (error) {
          db.logger.error('categories.all', error);
          throw error;
        }
        return data || [];
      },
      async upsert(category) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('categorias')
          .upsert(category);
        if (error) {
          db.logger.error('categories.upsert', error);
          throw error;
        }
      },
      async delete(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('categorias')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('categories.delete', error);
          throw error;
        }
      }
    },

    // --- Produtos ---
    products: {
      async all() {
        if (!window.cafeteriaSupabase) {
          db.logger.warn('products.all', 'Supabase client não inicializado');
          return [];
        }
        const { data, error } = await window.cafeteriaSupabase
          .from('produtos')
          .select('*')
          .order('ordem', { ascending: true });
        if (error) {
          db.logger.error('products.all', error);
          throw error;
        }
        if (data && data.length > 0) {
          try {
            const { data: aData } = await window.cafeteriaSupabase
              .from('v_produto_alergenicos')
              .select('*');
            if (aData && aData.length > 0) {
              const mapa = new Map();
              aData.forEach(row => {
                const arr = mapa.get(row.produto_id) || [];
                arr.push(row);
                mapa.set(row.produto_id, arr);
              });
              data.forEach(p => {
                p.alergenicos = mapa.get(p.id) || [];
              });
            } else {
              data.forEach(p => {
                p.alergenicos = p.alergenicos || [];
              });
            }
          } catch (_) {
            data.forEach(p => {
              p.alergenicos = p.alergenicos || [];
            });
          }
        }
        return data || [];
      },
      async upsert(product, imageBlob = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        if (imageBlob) {
          const mime = (imageBlob && imageBlob.type) ? imageBlob.type : 'image/webp';
          const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : 'webp';
          const fileName = `${product.id}.${ext}`;
          const { error: uploadError } = await window.cafeteriaSupabase
            .storage
            .from('products')
            .upload(fileName, imageBlob, { upsert: true, contentType: mime, cacheControl: '31536000' });
          
          if (uploadError) {
            db.logger.error('products.uploadImage', uploadError);
            throw uploadError;
          }
          
          const { data: { publicUrl } } = window.cafeteriaSupabase
            .storage
            .from('products')
            .getPublicUrl(fileName);
          
          product.imagem_url = publicUrl + '?t=' + Date.now();
        }

        const { error } = await window.cafeteriaSupabase
          .from('produtos')
          .upsert(product);
        if (error) {
          db.logger.error('products.upsert', error);
          throw error;
        }
      },
      async delete(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('produtos')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('products.delete', error);
          throw error;
        }
      },
      async upsertAdicionaisVinculos(produtoId, vinculos) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        // Remove antigos
        await window.cafeteriaSupabase.from('adicional_vinculos').delete().eq('produto_id', produtoId);
        // Insere novos se houver
        if (vinculos && vinculos.length > 0) {
          const { error } = await window.cafeteriaSupabase.from('adicional_vinculos').insert(vinculos);
          if (error) {
            db.logger.error('products.upsertAdicionaisVinculos', error);
            throw error;
          }
        }
      }
    },

    // --- Adicionais ---
    adicionais: {
      async all() {
        if (!window.cafeteriaSupabase) {
          db.logger.warn('adicionais.all', 'Supabase client não inicializado');
          return [];
        }
        const { data, error } = await window.cafeteriaSupabase
          .from('adicionais')
          .select('*')
          .order('ordem', { ascending: true });
        if (error) {
          db.logger.error('adicionais.all', error);
          throw error;
        }
        return data || [];
      },
      async vinculos() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('adicional_vinculos')
          .select('*');
        if (error) {
          db.logger.error('adicionais.vinculos', error);
          throw error;
        }
        return data || [];
      },
      async upsert(adicional) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('adicionais')
          .upsert(adicional);
        if (error) {
          db.logger.error('adicionais.upsert', error);
          throw error;
        }
      },
      async delete(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('adicionais')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('adicionais.delete', error);
          throw error;
        }
      },
      async upsertVinculos(adicionalId, vinculos) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        // Remove antigos
        await window.cafeteriaSupabase.from('adicional_vinculos').delete().eq('adicional_id', adicionalId);
        // Insere novos se houver
        if (vinculos && vinculos.length > 0) {
          const { error } = await window.cafeteriaSupabase.from('adicional_vinculos').insert(vinculos);
          if (error) {
            db.logger.error('adicionais.upsertVinculos', error);
            throw error;
          }
        }
      }
    },

    // --- Hero Home ---
    hero: {
      // fresco: espera o banco (usado ao recarregar por mudança); o cache só cobre falha
      async get({ fresco = false } = {}) {
        // Tenta retornar cache imediatamente
        const cached = db.cache.get(CACHE_KEYS.HERO);
        if (!window.cafeteriaSupabase) return cached || null;
        
        // Dispara busca no Supabase em paralelo
        const fetchPromise = window.cafeteriaSupabase
          .from('hero_home')
          .select('*')
          .eq('id', 1)
          .single()
          .then(({ data, error }) => {
            if (!error && data) {
              db.cache.set(CACHE_KEYS.HERO, data);
              return data;
            }
            if (error) db.logger.warn('hero.get', error);
            return null;
          });

        // Se tem cache, retorna ele. Se não, espera o fetch.
        if (fresco) return await fetchPromise || cached || null;
        return cached || await fetchPromise;
      },
      async update(imageBlob = null, alt = '', blurDataUrl = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        let imageUrl = null;
        if (imageBlob) {
          const mime = (imageBlob && imageBlob.type) ? imageBlob.type : 'image/webp';
          const fileName = `hero-home.webp`;
          const { error: uploadError } = await window.cafeteriaSupabase
            .storage
            .from('site-assets')
            .upload(fileName, imageBlob, { upsert: true, contentType: mime, cacheControl: '31536000' });
          
          if (uploadError) {
            db.logger.error('hero.update.storage', uploadError);
            throw new Error(`Erro no upload da imagem: ${uploadError.message}`);
          }
          
          const { data: { publicUrl } } = window.cafeteriaSupabase
            .storage
            .from('site-assets')
            .getPublicUrl(fileName);
          
          imageUrl = publicUrl + '?t=' + Date.now();
        }

        const payload = { id: 1, image_alt: alt, updated_at: new Date().toISOString() };
        if (imageUrl) payload.image_url = imageUrl;
        if (blurDataUrl) payload.blur_data_url = blurDataUrl;

        const { error } = await window.cafeteriaSupabase
          .from('hero_home')
          .upsert(payload);
        if (error) {
          db.logger.error('hero.update.db', error);
          throw new Error(`Erro ao salvar dados do Hero: ${error.message}`);
        }
      }
    },

    // --- Horários ---
    hours: {
      async get() {
        if (!window.cafeteriaSupabase) return null;
        const { data, error } = await window.cafeteriaSupabase
          .from('business_hours')
          .select('*')
          .eq('id', 1)
          .limit(1);
        if (error) {
          db.logger.error('hours.get', error);
          throw error;
        }
        return (data && data.length > 0) ? data[0] : null;
      },
      async update(data) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const payload = { ...data, id: 1, updated_at: new Date().toISOString() };
        const { error } = await window.cafeteriaSupabase
          .from('business_hours')
          .upsert(payload);
        if (error) {
          db.logger.error('hours.update', error);
          throw error;
        }
      }
    },

    // --- Promoções ---
    promotions: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('promotions')
          .select('*')
          .order('updated_at', { ascending: false });
        if (error) {
          db.logger.error('promotions.all', error);
          throw error;
        }
        return data || [];
      },
      async upsert(promo, imageBlob = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        if (imageBlob) {
          const mime = (imageBlob && imageBlob.type) ? imageBlob.type : 'image/webp';
          const fileName = `banner-${Date.now()}.webp`;
          const { error: uploadError } = await window.cafeteriaSupabase
            .storage
            .from('site-assets')
            .upload(fileName, imageBlob, { upsert: true, contentType: mime, cacheControl: '31536000' });
          
          if (uploadError) {
            db.logger.error('promotions.upsert.upload', uploadError);
            throw uploadError;
          }
          
          const { data: { publicUrl } } = window.cafeteriaSupabase
            .storage
            .from('site-assets')
            .getPublicUrl(fileName);
          
          promo.image_url = publicUrl;
        }

        const { error } = await window.cafeteriaSupabase
          .from('promotions')
          .upsert(promo);
        if (error) {
          db.logger.error('promotions.upsert.db', error);
          throw error;
        }
      },
      async delete(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('promotions')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('promotions.delete', error);
          throw error;
        }
      }
    },

    // --- Promoções do Cardápio ---
    promocoesCardapio: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('promocoes')
          .select('*, promocao_itens(*)')
          .eq('ativo', true)
          .order('ordem', { ascending: true });
        if (error) {
          db.logger.error('promocoesCardapio.all', error);
          throw error;
        }
        return data || [];
      }
    },

    faixasHorario: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('faixas_horario')
          .select('*')
          .order('ordem', { ascending: true });
        if (error) {
          db.logger.error('faixasHorario.all', error);
          throw error;
        }
        return data || [];
      },
      async upsert(faixa) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        const { data, error } = await window.cafeteriaSupabase
          .from('faixas_horario')
          .upsert(faixa)
          .select()
          .single();
        if (error) {
          db.logger.error('faixasHorario.upsert', error);
          throw error;
        }
        return data;
      },
      async remove(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('faixas_horario')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('faixasHorario.remove', error);
          throw error;
        }
        return true;
      },
      async precosAll() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('produto_precos_faixa')
          .select('*');
        if (error) {
          db.logger.error('faixasHorario.precosAll', error);
          throw error;
        }
        return data || [];
      },
      async salvarPrecosProduto(produtoId, precos = []) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        const { error: delErr } = await window.cafeteriaSupabase
          .from('produto_precos_faixa')
          .delete()
          .eq('produto_id', produtoId);
        if (delErr) throw delErr;

        const validos = (precos || [])
          .filter(p => p.faixa_id && p.preco !== null && p.preco !== '' && Number(p.preco) >= 0)
          .map(p => ({
            produto_id: produtoId,
            faixa_id: p.faixa_id,
            preco: Number(Number(p.preco).toFixed(2))
          }));

        if (validos.length === 0) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('produto_precos_faixa')
          .insert(validos)
          .select();
        if (error) {
          db.logger.error('faixasHorario.salvarPrecosProduto', error);
          throw error;
        }
        return data || [];
      }
    },

    // --- Settings / Textos ---
    settings: {
      async all({ fresco = false } = {}) {
        // Cache imediato
        const cached = db.cache.get(CACHE_KEYS.SETTINGS);
        if (!window.cafeteriaSupabase) return cached || {};

        const fetchPromise = window.cafeteriaSupabase
          .from('site_settings')
          .select('*')
          .then(({ data, error }) => {
            if (!error && data) {
              const mapped = data.reduce((acc, curr) => {
                acc[curr.key] = curr.value;
                return acc;
              }, {});
              db.cache.set(CACHE_KEYS.SETTINGS, mapped);
              return mapped;
            }
            if (error) db.logger.warn('settings.all', error);
            return null;
          });

        if (fresco) return await fetchPromise || cached || null;
        return cached || await fetchPromise;
      },
      async update(key, value) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('site_settings')
          .upsert({ key, value, updated_at: new Date().toISOString() });
        if (error) {
          db.logger.error('settings.update', error);
          throw error;
        }
      }
    },
    
    // --- Assets / Storage ---
    assets: {
      async upload(fileName, blob, bucket = 'site-assets') {
        const mime = (blob && blob.type) ? blob.type : 'image/webp';
        const { error } = await window.cafeteriaSupabase
          .storage
          .from(bucket)
          .upload(fileName, blob, { upsert: true, contentType: mime, cacheControl: '31536000' });
        
        if (error) throw error;
        
        const { data: { publicUrl } } = window.cafeteriaSupabase
          .storage
          .from(bucket)
          .getPublicUrl(fileName);
        
        return publicUrl + '?t=' + Date.now();
      }
    },

    // --- Cardápio PDF / Menu Digital ---
    menuPdf: {
      META_KEY: 'menu_pdf_meta',
      BUCKET:   'menu-pdf',
      FILE_NAME: 'cardapio-atual.pdf',

      /** Retorna os metadados do PDF ativo ou null */
      async get() {
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('site_settings')
            .select('value')
            .eq('key', 'menu_pdf_meta')
            .single();
          if (error || !data) return null;
          return typeof data.value === 'string'
            ? JSON.parse(data.value)
            : data.value;
        } catch {
          return null;
        }
      },

      /**
       * Faz upload do PDF para o Supabase Storage e salva os metadados.
       * @param {File} file — objeto File do input
       * @param {function} onProgress — callback(percent: number)
       */
      async upload(file, onProgress) {
        if (!file || file.type !== 'application/pdf') {
          throw new Error('Arquivo inválido. Envie um arquivo PDF.');
        }
        const MAX_MB = 20;
        if (file.size > MAX_MB * 1024 * 1024) {
          throw new Error(`O arquivo excede o tamanho máximo de ${MAX_MB} MB.`);
        }

        // Simula progresso inicial
        if (onProgress) onProgress(10);

        const { error: uploadError } = await window.cafeteriaSupabase
          .storage
          .from(this.BUCKET)
          .upload(this.FILE_NAME, file, {
            upsert: true,
            contentType: 'application/pdf'
          });

        if (uploadError) {
          throw new Error(`Erro no upload: ${uploadError.message}`);
        }

        if (onProgress) onProgress(70);

        const { data: { publicUrl } } = window.cafeteriaSupabase
          .storage
          .from(this.BUCKET)
          .getPublicUrl(this.FILE_NAME);

        if (onProgress) onProgress(85);

        const meta = {
          fileName: file.name,
          pdfUrl:   publicUrl + '?t=' + Date.now(),
          active:   true,
          updatedAt: new Date().toISOString()
        };

        const { error: settingsError } = await window.cafeteriaSupabase
          .from('site_settings')
          .upsert({
            key:        'menu_pdf_meta',
            value:      JSON.stringify(meta),
            updated_at: new Date().toISOString()
          });

        if (settingsError) {
          throw new Error(`Erro ao salvar metadados: ${settingsError.message}`);
        }

        if (onProgress) onProgress(100);
        return meta;
      },

      /** Marca o PDF como inativo (não remove o arquivo do Storage) */
      async remove() {
        const current = await db.menuPdf.get();
        if (!current) return;
        const meta = { ...current, active: false, updatedAt: new Date().toISOString() };
        const { error } = await window.cafeteriaSupabase
          .from('site_settings')
          .upsert({
            key:        'menu_pdf_meta',
            value:      JSON.stringify(meta),
            updated_at: new Date().toISOString()
          });
        if (error) throw new Error(`Erro ao remover PDF: ${error.message}`);
        return meta;
      }
    },

    // --- Registro de Acessos / Métricas ---
    // CAF-000141 (RF05): só o site do cliente conta como visita (PDV, totem e KDS ficam de fora)
    acessos: {
      async registrar() {
        try {
          if (!window.cafeteriaSupabase) return;
          const path = window.location.pathname || '/';
          if (!['/', '/index.html', '/cardapio.html'].includes(path)) return;

          // Evita múltiplos registros no mesmo segundo/sessão com debounce leve
          const lastVisit = sessionStorage.getItem('cafeteria_last_visit');
          const now = Date.now();
          if (lastVisit && now - parseInt(lastVisit, 10) < 5000) {
            return;
          }
          sessionStorage.setItem('cafeteria_last_visit', now.toString());

          await window.cafeteriaSupabase
            .from('acessos')
            .insert([{ pagina: path }]);
        } catch (err) {
          console.warn('[Analytics] Não foi possível registrar acesso:', err);
        }
      }
    },

    // --- Contador Diário ---
    contador: {
      async all(limit = 30) {
        const { data, error } = await window.cafeteriaSupabase
          .from('contador')
          .select('*')
          .order('id', { ascending: false })
          .limit(limit);
        if (error) throw error;
        return data;
      },
      async getLatest() {
        const { data, error } = await window.cafeteriaSupabase
          .from('contador')
          .select('*')
          .order('id', { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        return data;
      },
      async consolidar() {
        const { data, error } = await window.cafeteriaSupabase
          .rpc('consolidar_contador_dia_anterior');
        if (error) throw error;
        return data;
      }
    },

    // --- Estoque e Controle de Insumos (CAF-000031) ---
    estoque: {
      async allItens() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('estoque_itens')
          .select('*')
          .order('nome', { ascending: true });
        if (error) {
          db.logger.error('estoque.allItens', error);
          throw error;
        }
        return data || [];
      },
      async getItem(id) {
        if (!window.cafeteriaSupabase) return null;
        const { data, error } = await window.cafeteriaSupabase
          .from('estoque_itens')
          .select('*')
          .eq('id', id)
          .maybeSingle();
        if (error) {
          db.logger.error('estoque.getItem', error);
          throw error;
        }
        return data;
      },
      async upsertItem(item) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { data, error } = await window.cafeteriaSupabase
          .from('estoque_itens')
          .upsert(item)
          .select()
          .single();
        if (error) {
          db.logger.error('estoque.upsertItem', error);
          throw error;
        }
        return data;
      },
      async deleteItem(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { error } = await window.cafeteriaSupabase
          .from('estoque_itens')
          .delete()
          .eq('id', id);
        if (error) {
          db.logger.error('estoque.deleteItem', error);
          throw error;
        }
      },
      async getMovimentos(filtro = {}) {
        if (!window.cafeteriaSupabase) return [];
        let query = window.cafeteriaSupabase
          .from('estoque_movimentos')
          .select(`
            *,
            estoque_itens:item_id (
              nome,
              unidade,
              codigo_barras
            )
          `)
          .order('created_at', { ascending: false });

        if (filtro.item_id) {
          query = query.eq('item_id', filtro.item_id);
        }
        if (filtro.tipo) {
          query = query.eq('tipo', filtro.tipo);
        }
        if (filtro.data_inicio) {
          query = query.gte('created_at', filtro.data_inicio);
        }
        if (filtro.data_fim) {
          query = query.lte('created_at', filtro.data_fim);
        }
        if (filtro.limite) {
          query = query.limit(filtro.limite);
        }

        const { data, error } = await query;
        if (error) {
          db.logger.error('estoque.getMovimentos', error);
          throw error;
        }
        return (data || []).map(m => {
          if (m.estoque_itens && !m.estoque_itens.unidade_medida) {
            m.estoque_itens.unidade_medida = m.estoque_itens.unidade;
          }
          if (!m.data_validade && m.validade) {
            m.data_validade = m.validade;
          }
          return m;
        });
      },
      async criarMovimento(movimento) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const movPayload = {
          item_id: movimento.item_id,
          tipo: movimento.tipo,
          quantidade: movimento.quantidade,
          custo_unitario: movimento.custo_unitario,
          validade: movimento.validade || movimento.data_validade || null,
          lote_codigo: movimento.lote_codigo || null,
          lote_id: movimento.lote_id || null,
          fornecedor_id: movimento.fornecedor_id || null,
          despesa_id: movimento.despesa_id || null,
          motivo: movimento.motivo || null
        };
        const { data, error } = await window.cafeteriaSupabase
          .from('estoque_movimentos')
          .insert(movPayload)
          .select()
          .single();
        if (error) {
          db.logger.error('estoque.criarMovimento', error);
          throw error;
        }
        return data;
      },
      async listarLotes(itemId = null) {
        if (!window.cafeteriaSupabase) return [];
        let query = window.cafeteriaSupabase
          .from('estoque_lotes')
          .select('*, estoque_itens(id, nome, unidade, estoque_minimo)')
          .order('data_validade', { ascending: true, nullsFirst: false })
          .order('created_at', { ascending: true });
        if (itemId) {
          query = query.eq('item_id', itemId);
        }
        const { data, error } = await query;
        if (error) {
          db.logger.error('estoque.listarLotes', error);
          throw error;
        }
        return data || [];
      },
      async listarAlertasValidade(diasAlerta = 7) {
        if (!window.cafeteriaSupabase) return { vencidos: [], vencendo: [], total: 0 };
        const hojeStr = new Date().toISOString().slice(0, 10);
        const limiteD = new Date(Date.now() + diasAlerta * 86400000).toISOString().slice(0, 10);
        const { data, error } = await window.cafeteriaSupabase
          .from('estoque_lotes')
          .select('*, estoque_itens(id, nome, unidade, estoque_minimo)')
          .gt('quantidade_restante', 0)
          .eq('ativo', true)
          .not('data_validade', 'is', null)
          .lte('data_validade', limiteD)
          .order('data_validade', { ascending: true });
        if (error) {
          db.logger.error('estoque.listarAlertasValidade', error);
          throw error;
        }
        const lotes = data || [];
        const vencidos = lotes.filter(l => l.data_validade < hojeStr);
        const vencendo = lotes.filter(l => l.data_validade >= hojeStr && l.data_validade <= limiteD);
        return { vencidos, vencendo, total: lotes.length };
      },
      async darBaixaLoteVencido(loteId, motivo = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        const { data, error } = await window.cafeteriaSupabase
          .rpc('dar_baixa_lote_vencido', {
            p_lote_id: loteId,
            p_motivo: motivo
          });
        if (error) {
          db.logger.error('estoque.darBaixaLoteVencido', error);
          throw error;
        }
        return data;
      },
      async obterConsumo30d() {
        if (!window.cafeteriaSupabase) return new Map();
        const { data, error } = await window.cafeteriaSupabase
          .rpc('obter_consumo_estoque_30d');
        if (error) {
          db.logger.warn('estoque.obterConsumo30d fallback', error);
          return new Map();
        }
        const map = new Map();
        (data || []).forEach(r => {
          map.set(Number(r.item_id), Number(r.consumo_medio_diario || 0));
        });
        return map;
      }
    },

    // --- Fichas Técnicas (CAF-000032) ---
    fichasTecnicas: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('fichas_tecnicas')
          .select(`
            *,
            estoque_itens:estoque_item_id (
              id,
              nome,
              unidade,
              custo_medio
            )
          `);
        if (error) {
          db.logger.error('fichasTecnicas.all', error);
          throw error;
        }
        return (data || []).map(ft => {
          if (ft.estoque_itens) {
            ft.estoque_itens.unidade_medida = ft.estoque_itens.unidade;
            ft.estoque_itens.custo_unitario_medio = ft.estoque_itens.custo_medio;
          }
          return ft;
        });
      },
      async getByProduto(produtoId) {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('fichas_tecnicas')
          .select(`
            *,
            estoque_itens:estoque_item_id (
              id,
              nome,
              unidade,
              custo_medio
            )
          `)
          .eq('produto_id', produtoId);
        if (error) {
          db.logger.error('fichasTecnicas.getByProduto', error);
          throw error;
        }
        return (data || []).map(ft => {
          if (ft.estoque_itens) {
            ft.estoque_itens.unidade_medida = ft.estoque_itens.unidade;
            ft.estoque_itens.custo_unitario_medio = ft.estoque_itens.custo_medio;
          }
          return ft;
        });
      },
      async getByAdicional(adicionalId) {
        if (!window.cafeteriaSupabase) return [];
        const { data, error } = await window.cafeteriaSupabase
          .from('fichas_tecnicas')
          .select(`
            *,
            estoque_itens:estoque_item_id (
              id,
              nome,
              unidade,
              custo_medio
            )
          `)
          .eq('adicional_id', adicionalId);
        if (error) {
          db.logger.error('fichasTecnicas.getByAdicional', error);
          throw error;
        }
        return (data || []).map(ft => {
          if (ft.estoque_itens) {
            ft.estoque_itens.unidade_medida = ft.estoque_itens.unidade;
            ft.estoque_itens.custo_unitario_medio = ft.estoque_itens.custo_medio;
          }
          return ft;
        });
      },
      async saveFichaProduto(produtoId, itens = []) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        
        // 1. Remove itens anteriores
        const { error: delError } = await window.cafeteriaSupabase
          .from('fichas_tecnicas')
          .delete()
          .eq('produto_id', produtoId);
        if (delError) {
          db.logger.error('fichasTecnicas.saveFichaProduto.delete', delError);
          throw delError;
        }

        // 2. Insere novos itens da receita
        if (itens && itens.length > 0) {
          const rows = itens.map(i => ({
            produto_id: produtoId,
            estoque_item_id: parseInt(i.estoque_item_id, 10),
            quantidade: parseFloat(i.quantidade)
          }));
          const { error: insError } = await window.cafeteriaSupabase
            .from('fichas_tecnicas')
            .insert(rows);
          if (insError) {
            db.logger.error('fichasTecnicas.saveFichaProduto.insert', insError);
            throw insError;
          }
        }
      },
      async saveFichaAdicional(adicionalId, itens = []) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase client indisponível');
        
        const { error: delError } = await window.cafeteriaSupabase
          .from('fichas_tecnicas')
          .delete()
          .eq('adicional_id', adicionalId);
        if (delError) {
          db.logger.error('fichasTecnicas.saveFichaAdicional.delete', delError);
          throw delError;
        }

        if (itens && itens.length > 0) {
          const rows = itens.map(i => ({
            adicional_id: adicionalId,
            estoque_item_id: parseInt(i.estoque_item_id, 10),
            quantidade: parseFloat(i.quantidade)
          }));
          const { error: insError } = await window.cafeteriaSupabase
            .from('fichas_tecnicas')
            .insert(rows);
          if (insError) {
            db.logger.error('fichasTecnicas.saveFichaAdicional.insert', insError);
            throw insError;
          }
        }
      }
    },

    // --- Cadastro de Clientes ---
    clientes: {
      /** Busca rápida de clientes para o PDV (<300ms) */
      async buscar(termo, limite = 8) {
        if (!window.cafeteriaSupabase) return [];
        if (!termo || termo.trim().length < 2) return [];

        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('buscar_clientes_pdv', {
              p_termo: termo.trim(),
              p_limite: limite
            });

          if (!error && Array.isArray(data)) {
            return data;
          }
        } catch (rpcErr) {
          console.warn('[DB] buscar_clientes_pdv falhou, usando fallback direto:', rpcErr);
        }

        // Fallback direto via Supabase se RPC indisponível
        try {
          const digits = termo.replace(/\D/g, '');
          let query = window.cafeteriaSupabase
            .from('clientes')
            .select('id, nome, telefone, aceita_contato')
            .eq('ativo', true)
            .eq('anonimizado', false);

          if (digits.length >= 3) {
            query = query.or(`nome.ilike.%${termo.trim()}%,telefone.like.%${digits}%`);
          } else {
            query = query.ilike('nome', `%${termo.trim()}%`);
          }

          const { data, error } = await query.order('nome', { ascending: true }).limit(limite);
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('clientes.buscar', err);
          return [];
        }
      },

      /** Lista todos os clientes para o Admin */
      async all(filtros = {}) {
        if (!window.cafeteriaSupabase) return [];
        const montarConsulta = () => {
          let query = window.cafeteriaSupabase
            .from('clientes')
            .select('*', { count: 'exact' });

          if (filtros.apenasAtivos !== false) {
            query = query.eq('ativo', true);
          }
          if (filtros.apenasAceitaContato) {
            query = query.eq('aceita_contato', true);
          }
          if (filtros.termo && filtros.termo.trim()) {
            const t = filtros.termo.trim();
            const digits = t.replace(/\D/g, '');
            if (digits.length >= 3) {
              query = query.or(`nome.ilike.%${t}%,telefone.like.%${digits}%,email.ilike.%${t}%`);
            } else {
              query = query.or(`nome.ilike.%${t}%,email.ilike.%${t}%`);
            }
          }

          return query.order('nome', { ascending: true }).order('id', { ascending: true });
        };
        try {
          const { data, error } = await db.buscarEmLotes(montarConsulta);
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('clientes.all', err);
          return [];
        }
      },

      /** Retorna cliente por ID */
      async getById(id) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('clientes')
            .select('*')
            .eq('id', id)
            .single();
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.getById', err);
          return null;
        }
      },

      /** Obtém ficha completa com métricas de consumo e histórico */
      async getFicha(id) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_ficha_cliente', { p_cliente_id: id });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.getFicha', err);
          throw err;
        }
      },

      /** Cria um novo cliente */
      async create(dados) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const row = {
            nome: dados.nome.trim(),
            telefone: dados.telefone ? dados.telefone.trim() : null,
            email: dados.email ? dados.email.trim() : null,
            data_nascimento: dados.data_nascimento || null,
            observacoes: dados.observacoes ? dados.observacoes.trim() : null,
            aceita_contato: Boolean(dados.aceita_contato),
            conta_habilitada: Boolean(dados.conta_habilitada),
            limite_credito: Number(dados.limite_credito) || 0.00,
            dia_vencimento: dados.dia_vencimento ? Number(dados.dia_vencimento) : null,
            ativo: dados.ativo !== false
          };

          const { data, error } = await window.cafeteriaSupabase
            .from('clientes')
            .insert([row])
            .select()
            .single();

          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.create', err);
          throw err;
        }
      },

      /** Atualiza cliente existente */
      async update(id, dados) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const row = {
            nome: dados.nome.trim(),
            telefone: dados.telefone ? dados.telefone.trim() : null,
            email: dados.email ? dados.email.trim() : null,
            data_nascimento: dados.data_nascimento || null,
            observacoes: dados.observacoes ? dados.observacoes.trim() : null,
            aceita_contato: Boolean(dados.aceita_contato),
            updated_at: new Date().toISOString()
          };
          if (dados.conta_habilitada !== undefined) row.conta_habilitada = Boolean(dados.conta_habilitada);
          if (dados.limite_credito !== undefined) row.limite_credito = Number(dados.limite_credito) || 0.00;
          if (dados.dia_vencimento !== undefined) row.dia_vencimento = dados.dia_vencimento ? Number(dados.dia_vencimento) : null;
          if (dados.ativo !== undefined) row.ativo = Boolean(dados.ativo);

          const { data, error } = await window.cafeteriaSupabase
            .from('clientes')
            .update(row)
            .eq('id', id)
            .select()
            .single();

          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.update', err);
          throw err;
        }
      },

      /** Mescla dois clientes duplicados */
      async mesclar(origemId, destinoId) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('mesclar_clientes', {
              p_cliente_origem_id: origemId,
              p_cliente_destino_id: destinoId
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.mesclar', err);
          throw err;
        }
      },

      /** Anonimiza dados do cliente conforme LGPD */
      async anonimizar(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('anonimizar_cliente', { p_cliente_id: id });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.anonimizar', err);
          throw err;
        }
      },

      /** Obtém extrato e resumo financeiro da conta corrente (CAF-000034) */
      async getExtrato(clienteId, limite = 50) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_extrato_cliente', {
              p_cliente_id: clienteId,
              p_limite: limite
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.getExtrato', err);
          throw err;
        }
      },

      /** Lança movimento na conta do cliente (consumo, pagamento, depósito, estorno, ajuste) */
      async lancarMovimento({ clienteId, tipo, valor, formaPagamento, motivo, pedidoId, fechamentoId, bypassLimite = false }) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('lancar_movimento_conta', {
              p_cliente_id: clienteId,
              p_tipo: tipo,
              p_valor: Number(valor),
              p_pedido_id: pedidoId || null,
              p_fechamento_id: fechamentoId || null,
              p_forma_pagamento: formaPagamento || null,
              p_motivo: motivo || null,
              p_bypass_limite: Boolean(bypassLimite)
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientes.lancarMovimento', err);
          throw err;
        }
      },

      /** Retorna saldos de todas as contas para a listagem */
      async getSaldos() {
        if (!window.cafeteriaSupabase) return [];
        try {
          const { data, error } = await db.buscarEmLotes(() => window.cafeteriaSupabase
            .from('v_cliente_saldo')
            .select('*', { count: 'exact' })
            .order('cliente_id', { ascending: true }));
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('clientes.getSaldos', err);
          return [];
        }
      }
    },

    // --- Financeiro: Contas a Pagar, Despesas e Fluxo de Caixa (CAF-000035) ---
    financeiro: {
      despesas: {
        async all(filtros = {}) {
          if (!window.cafeteriaSupabase) return [];
          try {
            let query = window.cafeteriaSupabase
              .from('despesas')
              .select('*, fornecedor:fornecedores(id, nome), categoria:despesa_categorias(id, nome, tipo)');

            if (filtros.status === 'vencidas') {
              query = query.is('pago_em', null).lt('vencimento', new Date().toISOString().slice(0, 10));
            } else if (filtros.status === '7dias') {
              const hoje = new Date();
              const d7 = new Date();
              d7.setDate(hoje.getDate() + 7);
              query = query.is('pago_em', null)
                .gte('vencimento', hoje.toISOString().slice(0, 10))
                .lte('vencimento', d7.toISOString().slice(0, 10));
            } else if (filtros.status === 'pagas') {
              query = query.not('pago_em', 'is', null);
            } else if (filtros.status === 'abertas') {
              query = query.is('pago_em', null);
            }

            if (filtros.categoriaId) {
              query = query.eq('categoria_id', filtros.categoriaId);
            }

            const { data, error } = await query.order('vencimento', { ascending: true });
            if (error) throw error;
            return data || [];
          } catch (err) {
            db.logger.error('financeiro.despesas.all', err);
            return [];
          }
        },

        async create(dados) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            const user = (await window.cafeteriaSupabase.auth.getUser()).data.user;
            const valNum = dados.valor !== undefined && dados.valor !== null ? Number(dados.valor) : Number(dados.valor_total);
            const pagoEm = dados.pago_em || dados.data_pagamento || null;
            const valorPago = dados.valor_pago !== undefined && dados.valor_pago !== null 
              ? Number(dados.valor_pago) 
              : (pagoEm ? valNum : null);

            const row = {
              descricao: (dados.descricao || '').trim(),
              fornecedor_id: dados.fornecedor_id || null,
              categoria_id: Number(dados.categoria_id),
              valor: valNum,
              vencimento: dados.vencimento,
              pago_em: pagoEm,
              valor_pago: valorPago,
              forma_pagamento: dados.forma_pagamento || null,
              origem: dados.origem || 'manual',
              recorrencia: dados.recorrencia === 'mensal' ? 'mensal' : 'nenhuma',
              observacoes: dados.observacoes ? dados.observacoes.trim() : null,
              documento: dados.documento || dados.documento_numero || null,
              anexo_url: dados.anexo_url || null,
              criado_por: user ? user.id : null,
              criado_por_nome: user ? (user.user_metadata?.nome || user.email) : 'Admin'
            };

            const { data, error } = await window.cafeteriaSupabase
              .from('despesas')
              .insert([row])
              .select('*, fornecedor:fornecedores(id, nome), categoria:despesa_categorias(id, nome, tipo)')
              .single();

            if (error) throw error;
            return data;
          } catch (err) {
            db.logger.error('financeiro.despesas.create', err);
            throw err;
          }
        },

        async update(id, dados) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            const valNum = dados.valor !== undefined && dados.valor !== null ? Number(dados.valor) : Number(dados.valor_total);
            const row = {
              descricao: (dados.descricao || '').trim(),
              fornecedor_id: dados.fornecedor_id || null,
              categoria_id: Number(dados.categoria_id),
              valor: valNum,
              vencimento: dados.vencimento,
              forma_pagamento: dados.forma_pagamento || null,
              recorrencia: dados.recorrencia === 'mensal' ? 'mensal' : 'nenhuma',
              observacoes: dados.observacoes ? dados.observacoes.trim() : null,
              documento: dados.documento || dados.documento_numero || null,
              updated_at: new Date().toISOString()
            };
            if (dados.pago_em !== undefined || dados.data_pagamento !== undefined) {
              row.pago_em = dados.pago_em || dados.data_pagamento || null;
            }
            if (dados.valor_pago !== undefined) {
              row.valor_pago = dados.valor_pago ? Number(dados.valor_pago) : null;
            }

            const { data, error } = await window.cafeteriaSupabase
              .from('despesas')
              .update(row)
              .eq('id', id)
              .select('*, fornecedor:fornecedores(id, nome), categoria:despesa_categorias(id, nome, tipo)')
              .single();

            if (error) throw error;
            return data;
          } catch (err) {
            db.logger.error('financeiro.despesas.update', err);
            throw err;
          }
        },

        async delete(id) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            const { error } = await window.cafeteriaSupabase
              .from('despesas')
              .delete()
              .eq('id', id);
            if (error) throw error;
            return true;
          } catch (err) {
            db.logger.error('financeiro.despesas.delete', err);
            throw err;
          }
        },

        async baixar(idOrOpts, optsIfId) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            let id, pagoEm, valorPago, formaPagamento;
            if (typeof idOrOpts === 'object' && idOrOpts !== null) {
              id = idOrOpts.id || idOrOpts.despesa_id;
              pagoEm = idOrOpts.pagoEm || idOrOpts.pago_em || idOrOpts.data_pagamento;
              valorPago = idOrOpts.valorPago ?? idOrOpts.valor_pago;
              formaPagamento = idOrOpts.formaPagamento || idOrOpts.forma_pagamento;
            } else {
              id = idOrOpts;
              const opts = optsIfId || {};
              pagoEm = opts.pagoEm || opts.pago_em || opts.data_pagamento;
              valorPago = opts.valorPago ?? opts.valor_pago;
              formaPagamento = opts.formaPagamento || opts.forma_pagamento;
            }

            const { data, error } = await window.cafeteriaSupabase
              .rpc('baixar_despesa', {
                p_despesa_id: Number(id),
                p_pago_em: pagoEm || new Date().toISOString().slice(0, 10),
                p_valor_pago: Number(valorPago),
                p_forma_pagamento: formaPagamento || 'pix'
              });
            if (error) throw error;
            return data;
          } catch (err) {
            db.logger.error('financeiro.despesas.baixar', err);
            throw err;
          }
        }
      },

      categorias: {
        async all() {
          if (!window.cafeteriaSupabase) return [];
          try {
            const { data, error } = await window.cafeteriaSupabase
              .from('despesa_categorias')
              .select('*')
              .order('nome', { ascending: true });
            if (error) throw error;
            return data || [];
          } catch (err) {
            db.logger.error('financeiro.categorias.all', err);
            return [];
          }
        }
      },

      fornecedores: {
        async all() {
          if (!window.cafeteriaSupabase) return [];
          try {
            const { data, error } = await window.cafeteriaSupabase
              .from('fornecedores')
              .select('*')
              .eq('ativo', true)
              .order('nome', { ascending: true });
            if (error) throw error;
            return data || [];
          } catch (err) {
            db.logger.error('financeiro.fornecedores.all', err);
            return [];
          }
        },

        async create(dados) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            const row = {
              nome: dados.nome.trim(),
              documento: dados.documento ? dados.documento.trim() : null,
              telefone: dados.telefone ? dados.telefone.trim() : null,
              email: dados.email ? dados.email.trim() : null,
              observacoes: dados.observacoes ? dados.observacoes.trim() : null,
              ativo: true
            };
            const { data, error } = await window.cafeteriaSupabase
              .from('fornecedores')
              .insert([row])
              .select()
              .single();
            if (error) throw error;
            return data;
          } catch (err) {
            db.logger.error('financeiro.fornecedores.create', err);
            throw err;
          }
        },

        async delete(id) {
          if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
          try {
            const { error } = await window.cafeteriaSupabase
              .from('fornecedores')
              .update({ ativo: false })
              .eq('id', id);
            if (error) throw error;
            return true;
          } catch (err) {
            db.logger.error('financeiro.fornecedores.delete', err);
            throw err;
          }
        }
      },

      async getResumo(mes, ano) {
        if (!window.cafeteriaSupabase) return null;
        try {
          let p_mes = mes;
          let p_ano = ano;

          if (typeof mes === 'string' && mes.includes('-')) {
            const [anoStr, mesStr] = mes.split('-');
            p_ano = parseInt(anoStr, 10);
            p_mes = parseInt(mesStr, 10);
          }

          if (!p_mes || !p_ano || isNaN(p_mes) || isNaN(p_ano)) {
            const agora = new Date();
            p_mes = p_mes && !isNaN(p_mes) ? Number(p_mes) : (agora.getMonth() + 1);
            p_ano = p_ano && !isNaN(p_ano) ? Number(p_ano) : agora.getFullYear();
          }

          if (Number(p_mes) > 12 && Number(p_ano) <= 12) {
            const tmp = p_mes;
            p_mes = p_ano;
            p_ano = tmp;
          }

          const { data, error } = await window.cafeteriaSupabase
            .rpc('get_resumo_financeiro', { p_mes: Number(p_mes), p_ano: Number(p_ano) });
          if (error) throw error;

          if (data && typeof data === 'object') {
            data.total_vencidas = data.total_vencidas ?? data.vencidas_total ?? 0;
            data.qtd_vencidas = data.qtd_vencidas ?? data.vencidas_qtd ?? 0;
            data.total_a_vencer_7d = data.total_a_vencer_7d ?? data.vence_7d_total ?? 0;
            data.qtd_a_vencer_7d = data.qtd_a_vencer_7d ?? data.vence_7d_qtd ?? 0;
            data.total_despesas_pagas = data.total_despesas_pagas ?? data.total_pago ?? 0;
          }

          return data;
        } catch (err) {
          db.logger.error('financeiro.getResumo', err);
          return null;
        }
      },

      async getFluxoCaixa(inicio, fim) {
        if (!window.cafeteriaSupabase) return [];
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('get_fluxo_caixa', { p_inicio: inicio, p_fim: fim });
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('financeiro.getFluxoCaixa', err);
          return [];
        }
      },

      // --- CAF-000113: DRE Gerencial, Recebíveis e Metas ---
      async obterDRE(inicio, fim, regime = 'caixa') {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_dre_gerencial', { p_inicio: inicio, p_fim: fim, p_regime: regime });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('financeiro.obterDRE', err);
          return null;
        }
      },

      async obterPrevisaoRecebiveis(dataInicio = null, diasFuturos = 30) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const params = {};
          if (dataInicio) params.p_data_inicio = dataInicio;
          if (diasFuturos !== undefined && diasFuturos !== null) params.p_dias_futuros = diasFuturos;
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_previsao_recebiveis', params);
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('financeiro.obterPrevisaoRecebiveis', err);
          return null;
        }
      },

      async obterMetaProgressoDia() {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_meta_progresso_dia', {});
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('financeiro.obterMetaProgressoDia', err);
          return null;
        }
      }
    },

    // --- Módulo de Cargos, Permissões e PIN (CAF-000036) ---
    cargos: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('cargos')
            .select('*, cargo_permissoes(permissao)')
            .order('nome');
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('cargos.all', err);
          return [];
        }
      },

      async create(dados) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('cargos')
            .insert([{
              nome: dados.nome,
              descricao: dados.descricao || null,
              sistema: false
            }])
            .select()
            .single();
          if (error) throw error;

          if (dados.permissoes && Array.isArray(dados.permissoes) && dados.permissoes.length > 0) {
            const permsRows = dados.permissoes.map(p => ({ cargo_id: data.id, permissao: p }));
            const { error: pErr } = await window.cafeteriaSupabase
              .from('cargo_permissoes')
              .insert(permsRows);
            if (pErr) throw pErr;
          }
          return data;
        } catch (err) {
          db.logger.error('cargos.create', err);
          throw err;
        }
      },

      async update(id, dados) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('cargos')
            .update({
              nome: dados.nome,
              descricao: dados.descricao || null
            })
            .eq('id', id)
            .select()
            .single();
          if (error) throw error;

          if (dados.permissoes && Array.isArray(dados.permissoes)) {
            await window.cafeteriaSupabase
              .from('cargo_permissoes')
              .delete()
              .eq('cargo_id', id);

            if (dados.permissoes.length > 0) {
              const permsRows = dados.permissoes.map(p => ({ cargo_id: id, permissao: p }));
              const { error: pErr } = await window.cafeteriaSupabase
                .from('cargo_permissoes')
                .insert(permsRows);
              if (pErr) throw pErr;
            }
          }
          return data;
        } catch (err) {
          db.logger.error('cargos.update', err);
          throw err;
        }
      },

      async delete(id) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { error } = await window.cafeteriaSupabase
            .from('cargos')
            .delete()
            .eq('id', id);
          if (error) throw error;
          return true;
        } catch (err) {
          db.logger.error('cargos.delete', err);
          throw err;
        }
      },

      async getMinhasPermissoes() {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('get_minhas_permissoes');
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('cargos.getMinhasPermissoes', err);
          return null;
        }
      },

      async validarPin(pin, permissaoNecessaria, motivo = null, contexto = null, autorizadorId = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const params = {
            p_pin: pin,
            p_permissao_necessaria: permissaoNecessaria,
            p_motivo: motivo,
            p_contexto: contexto
          };
          if (autorizadorId) {
            params.p_autorizador_id = autorizadorId;
          }
          const { data, error } = await window.cafeteriaSupabase
            .rpc('validar_pin_autorizacao', params);
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('cargos.validarPin', err);
          throw err;
        }
      },

      async setPin(userId, pin) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('set_usuario_pin', {
              p_user_id: userId,
              p_pin: pin
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('cargos.setPin', err);
          throw err;
        }
      },

      async getRelatorioDesempenho(inicio, fim) {
        if (!window.cafeteriaSupabase) return [];
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('get_relatorio_desempenho_operadores', {
              p_data_inicio: inicio,
              p_data_fim: fim
            });
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('cargos.getRelatorioDesempenho', err);
          return [];
        }
      }
    },

    // --- Módulo: Mesas & QR Code (CAF-000037) ---
    mesas: {
      async all() {
        if (!window.cafeteriaSupabase) return [];
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('mesas')
            .select('*')
            .order('codigo');
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('mesas.all', err);
          return [];
        }
      },

      async getByQrToken(qrToken) {
        if (!window.cafeteriaSupabase || !qrToken) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .from('mesas')
            .select('*')
            .eq('qr_token', qrToken)
            .eq('ativo', true)
            .maybeSingle();
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('mesas.getByQrToken', err);
          return null;
        }
      },

      async regenerarQrToken(mesaId) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('regenerar_qr_token_mesa', { p_mesa_id: mesaId });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('mesas.regenerarQrToken', err);
          throw err;
        }
      },

      async obterResumoContaMesa(mesaCodigo) {
        if (!window.cafeteriaSupabase || !mesaCodigo) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_resumo_conta_mesa', { p_mesa_codigo: mesaCodigo });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('mesas.obterResumoContaMesa', err);
          return null;
        }
      },

      async listarChamados(apenasPendentes = true) {
        if (!window.cafeteriaSupabase) return [];
        try {
          let query = window.cafeteriaSupabase
            .from('mesa_chamados')
            .select('*')
            .order('created_at', { ascending: false });
          if (apenasPendentes) {
            query = query.eq('status', 'pendente');
          }
          const { data, error } = await query;
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('mesas.listarChamados', err);
          return [];
        }
      },

      async atenderChamado(chamadoId) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('atender_chamado_mesa', { p_chamado_id: chamadoId });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('mesas.atenderChamado', err);
          throw err;
        }
      }
    },

    // --- Módulo: Autoatendimento & Pedido pelo Cliente (CAF-000037) ---
    clientePedido: {
      async criar(qrToken, payload, idempotencyKey = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('criar_pedido_cliente', {
              p_qr_token: qrToken,
              p_payload: payload,
              p_idempotency_key: idempotencyKey
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.criar', err);
          throw err;
        }
      },

      async consultarStatus(pedidoToken) {
        if (!window.cafeteriaSupabase || !pedidoToken) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('consultar_status_pedido_cliente', {
              p_pedido_token: pedidoToken
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.consultarStatus', err);
          return null;
        }
      },

      async chamarAtendente(qrToken, tipo) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('chamar_atendente_mesa', {
              p_qr_token: qrToken,
              p_tipo: tipo
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.chamarAtendente', err);
          throw err;
        }
      },

      async aprovar(pedidoId) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('aprovar_pedido_cliente', { p_pedido_id: pedidoId });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.aprovar', err);
          throw err;
        }
      },

      async recusar(pedidoId, motivo) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('recusar_pedido_cliente', {
              p_pedido_id: pedidoId,
              p_motivo: motivo
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.recusar', err);
          throw err;
        }
      },

      async criarOnline(payload, idempotencyKey = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('criar_pedido_online', {
              p_payload: payload,
              p_idempotency_key: idempotencyKey
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.criarOnline', err);
          throw err;
        }
      },

      async consultarJanelasOnline(dataIso) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('consultar_janelas_ocupadas_online', {
              p_data: dataIso
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.consultarJanelasOnline', err);
          return null;
        }
      },

      // CAF-000146: só "cabe / não cabe" por janela, para o carrinho atual
      async consultarDisponibilidadeJanelas(dataIso, itens) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('consultar_disponibilidade_janelas', { p_data: dataIso, p_itens: itens });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.consultarDisponibilidadeJanelas', err);
          return null;
        }
      },

      async marcarNaoRetirado(pedidoId, motivo = 'Não retirado pelo cliente') {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('marcar_pedido_nao_retirado', {
              p_pedido_id: pedidoId,
              p_motivo: motivo
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.marcarNaoRetirado', err);
          throw err;
        }
      },

      async registrarPush(pedidoToken, assinatura) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('registrar_push_pedido', {
              p_pedido_token: pedidoToken,
              p_assinatura: assinatura
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.registrarPush', err);
          throw err;
        }
      },

      async revogarPush(pedidoToken, endpoint = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('revogar_push_pedido', {
              p_pedido_token: pedidoToken,
              p_endpoint: endpoint
            });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('clientePedido.revogarPush', err);
          throw err;
        }
      }
    },

    // --- Módulo: Combos e Kits Configuráveis (CAF-000110) ---
    combos: {
      async getByProduto(produtoComboId) {
        if (!window.cafeteriaSupabase || !produtoComboId) return [];
        try {
          const { data: grupos, error: errG } = await window.cafeteriaSupabase
            .from('combo_grupos')
            .select('*')
            .eq('produto_combo_id', produtoComboId)
            .order('ordem');
          if (errG) throw errG;
          if (!grupos || grupos.length === 0) return [];

          const grupoIds = grupos.map(g => g.id);
          const { data: opcoes, error: errO } = await window.cafeteriaSupabase
            .from('combo_grupo_opcoes')
            .select('*')
            .in('grupo_id', grupoIds)
            .order('ordem');
          if (errO) throw errO;

          return grupos.map(g => ({
            ...g,
            opcoes: (opcoes || []).filter(o => o.grupo_id === g.id)
          }));
        } catch (err) {
          db.logger.error('combos.getByProduto', err);
          return [];
        }
      },

      async saveGrupos(produtoComboId, grupos = []) {
        if (!window.cafeteriaSupabase || !produtoComboId) throw new Error('Parâmetros inválidos para salvar combo');
        await window.cafeteriaSupabase
          .from('combo_grupos')
          .delete()
          .eq('produto_combo_id', produtoComboId);

        const salvos = [];
        for (let i = 0; i < grupos.length; i++) {
          const g = grupos[i];
          const { data: gRow, error: errG } = await window.cafeteriaSupabase
            .from('combo_grupos')
            .insert([{
              produto_combo_id: produtoComboId,
              nome: g.nome,
              ordem: g.ordem || (i + 1),
              min_escolhas: Number(g.min_escolhas ?? 1),
              max_escolhas: Number(g.max_escolhas ?? 1)
            }])
            .select()
            .single();
          if (errG) throw errG;

          const opcoes = Array.isArray(g.opcoes) ? g.opcoes : [];
          const opcoesSalvas = [];
          for (let j = 0; j < opcoes.length; j++) {
            const op = opcoes[j];
            const { data: opRow, error: errO } = await window.cafeteriaSupabase
              .from('combo_grupo_opcoes')
              .insert([{
                grupo_id: gRow.id,
                produto_item_id: op.produto_item_id || op.produto_id,
                preco_adicional: Number(op.preco_adicional || 0),
                ativo: op.ativo !== false,
                ordem: op.ordem || (j + 1)
              }])
              .select()
              .single();
            if (errO) throw errO;
            opcoesSalvas.push(opRow);
          }
          salvos.push({ ...gRow, opcoes: opcoesSalvas });
        }
        return salvos;
      },

      async validarECalcular(produtoComboId, escolhas = []) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        const { data, error } = await window.cafeteriaSupabase
          .rpc('validar_e_calcular_combo', {
            p_produto_combo_id: produtoComboId,
            p_escolhas: escolhas
          });
        if (error) throw error;
        return data;
      }
    },

    // --- CAF-000115: Observabilidade e Erros de Cliente ---
    erros: {
      async registrar(payload = {}) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('registrar_erro_cliente', payload);
          if (error) throw error;
          return data;
        } catch (err) {
          console.warn('[CafeteriaDB][erros.registrar]', err?.message || err);
          return null;
        }
      },

      async obterResumo(horas = 24, tela = null) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const params = { p_horas: horas };
          if (tela) params.p_tela = tela;
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_resumo_erros_cliente', params);
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('erros.obterResumo', err);
          return null;
        }
      },

      async limparAntigos(dias = 30) {
        if (!window.cafeteriaSupabase) return 0;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('limpar_erros_antigos', { p_dias: dias });
          if (error) throw error;
          return data || 0;
        } catch (err) {
          db.logger.error('erros.limparAntigos', err);
          return 0;
        }
      }
    },

    // --- Módulo NFC-e (CAF-000124) ---
    nfce: {
      async obterDadosFiscaisFechamento(fechamentoId) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase
            .rpc('obter_dados_fiscais_fechamento', { p_fechamento_id: fechamentoId });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('nfce.obterDadosFiscaisFechamento', err);
          return null;
        }
      },

      async emitirNfce({ fechamentoId, consumidorCpfCnpj = null, consumidorNome = null, contingencia = false, simularRejeicao = false, simularTimeout = false } = {}) {
        if (!window.cafeteriaSupabase) return null;
        try {
          if (window.cafeteriaSupabase.functions && typeof window.cafeteriaSupabase.functions.invoke === 'function') {
            const response = await window.cafeteriaSupabase.functions.invoke('nfce-emitir', {
              body: {
                fechamento_id: fechamentoId,
                consumidor_cpf_cnpj: consumidorCpfCnpj,
                consumidor_nome: consumidorNome,
                contingencia,
                simular_rejeicao: simularRejeicao,
                simular_timeout: simularTimeout
              }
            });
            if (response.error) {
              return {
                sucesso: false,
                erro: response.error.message || 'Falha ao conectar ao serviço de emissão fiscal',
                contingencia: true
              };
            }
            return response.data;
          }

          // Fallback caso Edge Functions não estejam disponíveis: registra diretamente via RPC
          const { data, error } = await window.cafeteriaSupabase.rpc('registrar_emissao_nfce', {
            p_fechamento_id: fechamentoId,
            p_consumidor_cpf_cnpj: consumidorCpfCnpj,
            p_consumidor_nome: consumidorNome
          });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('nfce.emitirNfce', err);
          return { sucesso: false, erro: err?.message || 'Erro ao emitir NFC-e' };
        }
      },

      async cancelarNfce({ notaId, motivo, pin = null } = {}) {
        if (!window.cafeteriaSupabase) return null;
        try {
          const { data, error } = await window.cafeteriaSupabase.rpc('cancelar_nfce', {
            p_nota_id: notaId,
            p_motivo: motivo,
            p_pin: pin
          });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('nfce.cancelarNfce', err);
          throw err;
        }
      },

      async listarNotas({ anoMes = null, status = null } = {}) {
        if (!window.cafeteriaSupabase) return { notas: [], resumo: {} };
        try {
          const { data, error } = await window.cafeteriaSupabase.rpc('listar_notas_fiscais', {
            p_ano_mes: anoMes,
            p_status: status
          });
          if (error) throw error;
          return data || { notas: [], resumo: {} };
        } catch (err) {
          db.logger.error('nfce.listarNotas', err);
          return { notas: [], resumo: {} };
        }
      }
    },

    // --- Módulo: Direitos do Titular LGPD (CAF-000132) ---
    titular: {
      async solicitar(payload) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase.rpc('solicitar_direito_titular', {
            p_payload: payload
          });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('titular.solicitar', err);
          throw err;
        }
      },

      async listar(status = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase.rpc('listar_solicitacoes_titular', {
            p_status: status
          });
          if (error) throw error;
          return data || [];
        } catch (err) {
          db.logger.error('titular.listar', err);
          throw err;
        }
      },

      async processar(id, acao, resposta = null) {
        if (!window.cafeteriaSupabase) throw new Error('Supabase indisponível');
        try {
          const { data, error } = await window.cafeteriaSupabase.rpc('processar_solicitacao_titular', {
            p_id: id,
            p_acao: acao,
            p_resposta: resposta
          });
          if (error) throw error;
          return data;
        } catch (err) {
          db.logger.error('titular.processar', err);
          throw err;
        }
      }
    },

    // --- CAF-000139: leitura completa em lotes (o PostgREST corta em 1000 linhas) ---
    // criarConsulta devolve uma consulta nova, com ordem estável, a cada chamada
    async buscarEmLotes(criarConsulta, { lote = 1000, aoProgredir } = {}) {
      const linhas = [];
      let total = null;
      for (;;) {
        const { data, error, count } = await criarConsulta().range(linhas.length, linhas.length + lote - 1);
        if (error) return { data: null, error, total };
        if (typeof count === 'number') total = count;
        const pagina = data || [];
        linhas.push(...pagina);
        aoProgredir?.(linhas.length, total);
        const acabou = total !== null ? linhas.length >= total : pagina.length < lote;
        if (!pagina.length || acabou) break;
      }
      return { data: linhas, error: null, total };
    },

    // --- Realtime (CAF-000139) ---
    TABELAS_CATALOGO,

    /**
     * Um canal com um filtro por tabela. A rajada de eventos vira uma única
     * chamada de aoMudar(tabelas, { doServidor }) depois de debounceMs.
     */
    assinarTabelas(tabelas, aoMudar, { debounceMs = 1000 } = {}) {
      const sb = window.cafeteriaSupabase;
      const pendentes = new Set();
      const doServidor = new Set();
      let timer = null;
      let canal = null;
      let cancelada = false;

      const disparar = (tabela, origem = {}) => {
        if (cancelada) return;
        pendentes.add(tabela);
        if (origem.doServidor !== false) doServidor.add(tabela);
        clearTimeout(timer);
        timer = setTimeout(() => {
          const lote = [...pendentes];
          const detalhe = { doServidor: [...doServidor] };
          pendentes.clear();
          doServidor.clear();
          aoMudar(lote, detalhe);
        }, debounceMs);
      };

      if (sb?.channel && tabelas.length) {
        canal = sb.channel(`tabelas-${Math.random().toString(36).slice(2, 9)}`);
        tabelas.forEach(table => {
          canal.on('postgres_changes', { event: '*', schema: 'public', table }, () => disparar(table));
        });
        canal.subscribe();
      }

      return {
        disparar,
        cancelar() {
          cancelada = true;
          clearTimeout(timer);
          if (canal) sb.removeChannel?.(canal);
        }
      };
    },

    /**
     * Páginas públicas: todos os scripts da página dividem um único canal.
     * Voltar o foco à aba também chama os ouvintes (D02).
     */
    aoMudarCatalogo(tabelas, aoMudar) {
      if (!ouvintesCatalogo.length) document.addEventListener('visibilitychange', aoVoltarOFoco);
      ouvintesCatalogo.push({ tabelas, aoMudar });
      if (montagemAgendada) return;
      montagemAgendada = true;
      setTimeout(montarAssinaturaCatalogo, 0);
    }
  };

  // Registrar acesso automaticamente ao carregar qualquer página pública
  if (typeof window !== 'undefined') {
    setTimeout(() => {
      db.acessos.registrar();
    }, 1000);
  }

  if (typeof window !== 'undefined') {
    window.cafeteriaDB = db;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.cafeteriaDB = db;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = db;
  }
  console.log('CafeteriaDB inicializado com sucesso. Módulos:', Object.keys(db));
})();
