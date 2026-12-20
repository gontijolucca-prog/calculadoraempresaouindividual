/**
 * Ponto de entrada de compatibilidade para cópias de segurança e operações
 * auditadas. A persistência da contabilidade passou a ser central (Firestore
 * lida pela app e escrita apenas pela API autenticada); já não há cache local
 * com valor de verdade para a contabilidade.
 */
export {
  exportarBackupJson,
  restaurarBackup,
  validarBackupJson,
  type ResultadoRestauro,
} from './backup';
export { atualizarConfiguracao, registarExportacaoSaft } from './motor';
