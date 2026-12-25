import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { estadoPDV, resetarEstadoPDV } from '../js/pdv/estado.js';
import { registrarValeFidelidadePDV, formatarCodigoVale } from '../js/pdv/vale-fidelidade.js';

const pagina = fs.readFileSync('pedidos.html', 'utf8');
const esperar = () => new Promise((r) => setTimeout(r, 0));

describe('CAF-000148 / CAF-000149: PDV', () => {
  let rpc;

  beforeEach(() => {
    resetarEstadoPDV();
    document.body.innerHTML = `<input id="fechar-conta-vale-codigo">
      <div id="fechar-conta-fidelidade" class="hidden"><strong id="fechar-conta-fidelidade-texto"></strong>
      <button id="btn-beneficio-aniversario" class="hidden"></button></div>`;
    rpc = vi.fn();
    window.cafeteriaSupabase = { rpc };
    window.showToast = vi.fn();
    registrarValeFidelidadePDV();
  });

  afterEach(() => {
    delete window.cafeteriaSupabase;
    delete window.showToast;
  });

  it('CA05: o vale cobre só o saldo, descontando o que já foi lançado', async () => {
    estadoPDV.currentPartes = [{ pagamentos: [{ forma: 'vale_presente', codigo: 'ABCDEFGHJKLM', valor: 4 }] }];
    document.getElementById('fechar-conta-vale-codigo').value = 'abcd-efgh-jklm';
    rpc.mockResolvedValue({ data: { encontrado: true, saldo: 10, utilizavel: true, validade: '2027-12-01' }, error: null });

    const pagamento = await estadoPDV.fn.prepararPagamentoVale(25);
    expect(pagamento).toMatchObject({ forma: 'vale_presente', codigo: 'ABCDEFGHJKLM', valor: 6 });
  });

  it('CA06: recusa vale fora da validade ou sem saldo', async () => {
    document.getElementById('fechar-conta-vale-codigo').value = 'ABCDEFGHJKLM';
    rpc.mockResolvedValue({ data: { encontrado: true, saldo: 10, utilizavel: false, validade: '2025-01-01' }, error: null });
    expect(await estadoPDV.fn.prepararPagamentoVale(5)).toBeNull();
  });

  it('CA09 (149): mostra o nível e quanto falta', async () => {
    rpc.mockResolvedValue({ data: { ativo: true, participa: true, nivel: 'Camarote', proximo: 'Coxia', falta: 150, aniversario_disponivel: true } });
    await estadoPDV.fn.atualizarFidelidadeFechamento('cliente-1');
    await esperar();
    expect(document.getElementById('fechar-conta-fidelidade-texto').textContent).toMatch(/Camarote · faltam R\$\s150,00 para Coxia/);
    expect(document.getElementById('btn-beneficio-aniversario').classList.contains('hidden')).toBe(false);
  });

  it('o PDV oferece o vale como forma de pagamento e a venda', () => {
    expect(pagina).toContain('<option value="vale_presente">');
    expect(pagina).toContain('id="btn-vender-vale"');
    expect(formatarCodigoVale('abcdefghjklm')).toBe('ABCD-EFGH-JKLM');
  });
});
