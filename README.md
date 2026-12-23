# Organiza Contas

Aplicação financeira compartilhada em HTML, CSS e JavaScript. A versão VPS usa uma API Node.js 24, SQLite em volume persistente e comprovantes locais privados. Não depende de Vercel ou Firebase em execução.

## Desenvolvimento

```powershell
Copy-Item .env.example .env
npm.cmd run admin -- create-master seu-email@exemplo.com "Administrador"
npm.cmd start
```

Abra `http://localhost:3000`. `create-master` funciona somente em banco vazio. Para migrar dados existentes, importe primeiro; não crie um banco paralelo com novos usuários. Senhas são solicitadas no terminal sem eco.

```powershell
npm.cmd test
```

## Funcionalidades e operação

- Login com senha local (scrypt) e sessão HttpOnly; login Google opcional via OAuth Web.
- Papéis master, proprietário, editor e leitor verificados no servidor.
- Gerenciamentos, limites mensais, planejamento de caixa, cartões, lançamentos, parcelas e recorrências.
- Comprovantes privados de até 10 MB, acessíveis somente a membros ativos.
- Atualização entre participantes por consulta a cada 5 segundos; alterações locais disparam atualização imediata.
- Uma instância da API com SQLite/WAL. Não escale para múltiplas réplicas escrevendo no mesmo volume.

Consulte [Implantação e migração](deploy/README.md). Os arquivos Firebase são mantidos como referência da origem; não são servidos pela API nem incluídos na imagem Docker. [FIREBASE_SETUP.md](FIREBASE_SETUP.md) descreve exclusivamente a versão antiga.

O [GitHub Actions](.github/workflows/deploy.yml) testa pull requests e publica a `main` na VPS. Veja [CI/CD, secrets e rollback](deploy/CI-CD.md).

## Backup portátil fora da VPS

Entre como master e abra **Configurações → Backup completo → Gerar e baixar backup**. A sessão master ativa autoriza a exportação, sem solicitar novamente a senha de login. Escolha uma senha exclusiva para o backup, de pelo menos 12 caracteres, preferencialmente aleatória e longa. O arquivo `.ocbackup` contém o banco SQLite consistente, os comprovantes referenciados e a chave dos comprovantes, protegidos com AES-256-GCM e derivação scrypt. Sessões são removidas somente da cópia; os usuários precisarão entrar novamente após a restauração. O download não modifica a base ativa. A exportação web limita banco + comprovantes a 512 MiB; use também o backup operacional para bases maiores. Guarde o arquivo e a senha em locais distintos, fora da VPS.

### Recuperar em uma nova máquina (Node.js 24 e tar)

```bash
node server/decrypt-backup.mjs organiza-contas-DATA.ocbackup recuperado.tar.gz
mkdir -m 700 recuperacao
tar -xzf recuperado.tar.gz -C recuperacao
```

Informe a senha do backup no terminal. O utilitário rejeita senha errada ou arquivo adulterado e não sobrescreve arquivo de saída existente. Só extraia arquivos de backups próprios e confiáveis. O TAR decifrado contém material sensível: não envie ao Git, não coloque em diretórios públicos e mantenha permissões restritas.

Em uma instalação nova e parada, copie `recuperacao/organiza.sqlite` e `recuperacao/uploads/` para o volume de dados vazio, com proprietário e permissões adequados ao usuário do container. Configure `ATTACHMENT_ENCRYPTION_KEY` no .env com o conteúdo de `recuperacao/attachment-key.txt`. Não copie esse TXT para o volume público. Configure novamente domínio, OAuth, chaves VAPID e demais parâmetros de implantação (não são incluídos). Não substitua arquivos de um banco em execução nem reutilize WAL/SHM de outra instalação. Teste login, contagens e comprovantes em uma instância isolada antes de produção. Apague com segurança as cópias decifradas quando não forem mais necessárias. Consulte também deploy/README.md para a operação e o backup periódico local.


## Organiza Agenda

Módulo pessoal vinculado à conta autenticada, independente dos gerenciamentos financeiros (inclusive usuários que só têm acesso de leitura às finanças). Permite cadastrar consultas, exames, retornos e outros compromissos, visualizar o calendário, editar, concluir, cancelar e excluir. A atualização cria as tabelas SQLite automaticamente; os backups existentes incluem os novos registros. A exportação portátil não leva as autorizações de push da agenda; reative os dispositivos após restaurá-la.

### Compartilhar compromissos

No cadastro, informe opcionalmente o e-mail de outra conta ativa do Organiza Contas. Em um agendamento existente, use **Compartilhar** para adicionar pessoas (até 20 por compromisso) e remover acessos. Os convidados recebem a mesma informação na própria Agenda, inclusive local e observações, em modo de consulta; não podem editar, excluir ou redistribuir o agendamento. O criador pode alterar o compromisso e revogar acessos; o convidado pode removê-lo da própria agenda sem afetar o original. O filtro Origem separa os compromissos criados por você dos recebidos. O calendário é atualizado ao entrar, pelo botão Atualizar e a cada 15 segundos enquanto a Agenda está visível.

Cada pessoa compartilhada que tiver autorizado as notificações no seu aparelho recebe o mesmo lembrete do dia anterior, sem detalhes privados no push. As tabelas de compartilhamento são criadas automaticamente e incluídas no backup SQLite.

### Lembretes do PWA

O lembrete padrão é um dia antes da data agendada, a partir das 08:00 no fuso `America/Sao_Paulo`. O servidor verifica os lembretes a cada minuto e envia Web Push ao dispositivo que optou por recebê-los. Compromissos concluídos, cancelados ou sem lembrete não geram envio. O conteúdo da notificação não revela título, local, categoria nem observações do compromisso na tela bloqueada.

- Configure no .env persistente da VPS as chaves existentes `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY` e `WEB_PUSH_CONTACT`. Se ainda não existem, gere o par **uma única vez** com `npx web-push generate-vapid-keys --json`, mantenha a chave privada fora do Git e reinicie o serviço. Não substitua um par em uso: os dispositivos previamente inscritos podem precisar ser registrados novamente.
- No PWA, abra Organiza Agenda e pressione **Ativar notificações**. A página verifica o suporte, a permissão do sistema e a inscrição no servidor ao entrar e ao retornar ao app. No iOS, use a versão instalada na Tela de Início.
- A inscrição é independente dos avisos financeiros. Sair da conta remove a inscrição da agenda neste navegador; ao entrar novamente, confira a situação e ative se necessário.
- O envio funciona com o app fechado, desde que a VPS, o serviço de push, a internet e as permissões de notificação estejam disponíveis. O sistema tenta novamente durante o dia anterior em caso de falha temporária; não garante o instante exato da exibição no aparelho.

### Organiza Senhas (beta experimental)

A imagem Docker habilita o módulo beta com `ORGANIZA_VAULT_BETA=1`, sem exigir alteração do Compose já instalado na VPS. Para desabilitá-lo, passe explicitamente `ORGANIZA_VAULT_BETA=0` no ambiente do contêiner. Fora do Docker o módulo continua desativado por padrão; para testar localmente, use uma base separada e `ORGANIZA_VAULT_BETA=1 npm start`. Use somente credenciais fictícias até revisão independente de segurança.

- O cofre é pessoal: a autenticação normal controla o acesso ao envelope, e uma frase-senha mestra independente desbloqueia os dados no navegador. Não há compartilhamento administrativo.
- Formato v1: Web Crypto, PBKDF2-HMAC-SHA-256 (600 mil iterações, salt aleatório de 16 bytes), chave de dados aleatória de 256 bits e AES-256-GCM com IV de 96 bits aleatório por operação. A autenticação inclui o identificador da conta/cofre, finalidade e revisão dos dados. A API recebe apenas envelope autenticado criptografado (títulos, senha, login, site, notas, categorias, favoritos e datas ficam no payload).
- Guarde a chave aleatória de recuperação de 256 bits offline: ela permite criar uma nova senha mestra no mesmo cofre/conta. A senha mestra, a chave de dados e a chave de recuperação em claro não são persistidas pelo app. Sem a senha ou a chave de recuperação, a redefinição do login não recupera o cofre.
- Bloqueio ao sair do módulo, ocultar a aba, deixar a página ou após dois minutos de inatividade. A perda de foco isolada (por exemplo, uma janela do navegador) não bloqueia imediatamente nem descarta o formulário; as demais proteções permanecem. O módulo usa controles de entrada sem submissão nativa de login para reduzir a interferência de gerenciadores de senhas, mas o navegador ainda pode oferecer salvamento: recuse para a senha mestra. As referências são descartadas (JavaScript não garante sobrescrita da memória). Clipboard, preenchimento do navegador, captura de tela e dispositivo comprometido não estão sob controle do cofre.
- Revisões otimistas evitam sobrescrita acidental por outra sessão. O servidor não consegue verificar a autenticidade criptográfica do conteúdo ou impedir a destruição intencional por alguém com sessão/servidor comprometido.
- Exportação de envelope criptografado está disponível; restauração via interface ainda não implementada. O backup integral da aplicação preserva a tabela de envelopes. A chave é vinculada ao ID imutável da conta; não migre envelopes entre contas.
- Limitações da beta: código entregue pelo mesmo servidor/origem do restante da SPA; XSS, código malicioso, dependências ou servidor comprometidos podem capturar segredos durante o desbloqueio. Antes de produção: revisão de segurança, isolamento de origem, testes de navegador/PWA, autenticação multifator, restauração testada e estratégia de recuperação/rollback. Não usar credenciais reais nesta etapa.

### Carrinho em tempo real (Organiza Compras)

Abra **Compras → Carrinho** para simular o valor da compra antes do caixa. Na câmera, use a moldura retangular horizontal, em pé ou deitado, e mantenha toda a etiqueta dentro dela (descrição, preços e código de barras). Apenas essa região é capturada, antes de reduzir a resolução; o envio de foto continua lendo a imagem inteira. Também é possível informar o código, nome e preço manualmente. O leitor tenta decodificar o GTIN (BarcodeDetector quando disponível, ZBar no servidor) e reconhecer o texto e o preço de varejo com Tesseract, sem contratar uma API de OCR. O preço só é sugerido após duas leituras concordantes de um recorte ampliado, normalizado e binarizado (ImageMagick); se a leitura for inconclusiva, o campo fica em branco para confirmação manual, sem preencher preço histórico automaticamente. A foto JPEG é processada temporariamente no servidor e apagada ao fim da requisição. A imagem Docker instala as ferramentas; para rodar localmente com OCR, instale `tesseract-ocr`, `tesseract-ocr-por`, `tesseract-ocr-eng`, `zbar-tools` e `imagemagick`. A pesquisa de GTIN usa somente o histórico do gerenciamento e marca preços antigos como estimativas; códigos de barras comuns não contém o preço da loja. A leitura pode falhar ou confundir embalagens, promoções e valores de atacado; revise sempre o preço unitário e a unidade antes de adicionar.

Ajuste a quantidade, inclusive produtos pesados, preço e orçamento; o total é calculado em centavos. O carrinho é um rascunho local por usuário e gerenciamento, salvo neste dispositivo, sem sincronização entre dispositivos. Pode ser preenchido manualmente mesmo se a leitura remota estiver indisponível (desde que o app já esteja aberto). Nenhuma nota, despesa ou movimentação financeira é criada automaticamente.
