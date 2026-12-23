import { toast } from 'sonner';

export function toastBucketCreated(name: string, connected: boolean) {
  if (connected) toast.success(`Bucket "${name}" criado e adicionado em Arquivos.`);
  else {
    toast.warning(
      `Bucket "${name}" criado, mas não entrou em Arquivos. Clique em "Abrir arquivos" para tentar de novo.`,
    );
  }
}
