# Changelog

Todas as mudanças relevantes do Alcy são registradas neste arquivo.

O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota o [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## Unreleased

### Added

- **Paleta de comandos**: Ctrl+Shift+P, ou o campo na barra de título, encontra requisições, flows, ambientes, mock servers e configurações, e executa ações sem tirar as mãos do teclado.
- A resposta mostra quanto do tempo foi espera até o primeiro byte e quanto foi download.
- **Localizar e substituir no workspace**: nova aba no painel inferior (Ctrl+Shift+F) que busca um texto em collections, ambientes e abas abertas e o substitui só nos campos escolhidos. Autenticação e valores sensíveis ficam de fora da busca.
- Opção para sempre abrir itens da barra lateral em novas abas, mantendo as abas abertas anteriormente.
- **Git**: os ambientes entram nos commits e chegam completos a quem clonar o workspace. A opção vem marcada ao iniciar o Git e, num repositório que ainda não os versiona, fica em "Versionar ambientes", no menu do repositório.
- **Git**: mock servers, documentos e os arquivos usados pelos flows (como datasets) também entram nos commits e chegam a quem clonar ou fizer pull.
- **Git**: botão para descartar alterações não commitadas, tanto de um arquivo inteiro (como Coleções) quanto de um item só (uma requisição, pasta, flow ou ambiente), que volta a ficar como no último commit.
- Botão para formatar o body raw em JSON ou XML, mantendo comentários e variáveis `{{nome}}` como estão.
- Menu de botão direito no editor do body, com Copiar, Colar e comentar a linha, o texto selecionado ou tudo.
- Copiar e colar na árvore de collections: Ctrl+C copia as pastas e requisições selecionadas e Ctrl+V cola uma cópia na collection ou pasta clicada.
- Abas abertas também fecham com um clique da rodinha do mouse, com o mesmo aviso antes de descartar alterações não salvas.
- "Duplicar aba" no menu de botão direito das abas de requisição: abre ao lado uma cópia com os dados atuais da requisição, como rascunho que não fica salvo em nenhuma collection.
- "Duplicar" no menu de botão direito de flows e testes de carga na barra lateral: cria uma cópia logo abaixo do original, na mesma pasta, e a abre.
- Colar um comando cURL, wget ou grpcurl na busca do botão "+" abre a requisição numa nova aba, ainda não salva.
- **Servidor MCP local**: o Claude Code ou o Codex que você já usa no terminal pode agir no Alcy com a sua própria assinatura, sem chave de API. Ative em Configurações › Agente; as ações pedem sua aprovação no Alcy, com um modo de aprovação próprio, separado do chat, no botão da barra inferior.
- **Runner**: opção "Guardar corpo das requisições" mostra, em cada requisição do run, o corpo que foi enviado, com as variáveis resolvidas e os segredos mascarados. Também aparece no histórico e nos relatórios exportados.
- **Abrir HAR no gravador**: abra ou arraste um arquivo `.har` para o painel do Gravador HAR e inspecione as chamadas ali mesmo, sem criar collection.
- O Gravador HAR ganhou uma linha do tempo e a aba "Tempo", que mostram onde cada chamada gastou tempo, da conexão ao download.
- **Painéis flutuantes**: o chat do agente e o painel inferior podem ser destacados e ficar flutuando sobre a janela, no lugar e no tamanho que você quiser. Use o botão no cabeçalho do painel ou arraste-o pelo cabeçalho; para encaixar de volta, arraste até a borda.
- **Painel inferior dividido**: arraste a aba do Console, do Gravador HAR ou do Localizar e substituir para o lado direito do painel e veja duas ferramentas ao mesmo tempo. Arrastada para fora, a aba vira uma janela só dela.
- **Script em lote**: escreva um script de pré-requisição ou pós-resposta uma vez e adicione-o a todas as requisições de uma collection, pasta ou seleção. Dá para desfazer logo depois.
- **Revisão da importação**: antes de importar, veja o que vem de cada arquivo, compare cada script original com a versão do Alcy e saiba o que ficou de fora ou precisa de ajuste.
- **Scripts em collections e pastas**: escreva um script uma vez, nas configurações da collection ou pasta, e ele roda em todas as requisições de dentro. A aba Scripts da requisição mostra o que ela herda.
- **Scripts que fazem requisições**: `al.sendRequest` busca um token, por exemplo, antes do envio. Os scripts também aceitam `await` e podem pular o envio ou escolher a próxima requisição do runner.
- Variáveis dinâmicas como `{{$guid}}` e `{{$timestamp}}` recebem um valor novo a cada envio.
- **Recuperação da gravação HAR**: se o Alcy fechar inesperadamente durante uma gravação, o Gravador HAR pergunta ao reabrir se você quer recuperar as chamadas ou descartá-las.

### Changed

- Scripts do Postman, Insomnia e Bruno são convertidos para código legível do Alcy. Os que usam formas sem conversão direta são mantidos e rodam em modo compatível.
- Autenticação e scripts de collections e pastas importadas ficam na própria collection ou pasta, em vez de copiados em cada requisição.
- **Visual renovado**: telas mais organizadas, animações discretas e cores próprias para cada método, protocolo e status. O roxo agora marca só a ação principal e o que está selecionado.
- A tela inicial abre com os workspaces recentes em primeiro plano.
- A aba de novidades da versão mostra os principais recursos com imagens e animações, e permite filtrar e buscar as mudanças, inclusive das versões anteriores.
- As listas de seleção seguem o tema do app e podem ser filtradas digitando.
- O Gravador HAR guarda até 1000 capturas (antes eram 500).
- O atalho para buscar nas collections passa a ser Ctrl+K; Ctrl+Shift+F agora abre o localizar e substituir.
- Com parte do texto selecionada, Ctrl+/ e Ctrl+; comentam só o trecho selecionado (`/* */`), não mais a linha inteira.
- Scripts k6 importados como teste de carga podem ter até 512 KB. O limite pode ser alterado em Configurações › Requisições.
- Barra de abas abertas redesenhada com abas em altura total, separadores mais discretos e borda inferior alinhada à base da aba ativa e dos grupos.
- O menu de botão direito das abas agora usa "Fechar" em vez de "Excluir" nas ações que fecham abas.
- Barras laterais de collections e flows redesenhadas com guias verticais de hierarquia, nomes alinhados ao lado do método e destaque para a requisição ou flow aberto.
- Os rótulos das coleções aparecem como uma borda colorida à direita da linha para facilitar a distinção dos indicadores do Git.

### Fixed

- Importar do Postman, Insomnia ou Bruno não perde mais parâmetros de path, arquivos de formulário, exemplos de resposta, scripts, variáveis nem a ordem das requisições.
- Clicar em um botão com o Shift pressionado não deixa mais uma borda de seleção em volta dele. A borda continua aparecendo ao navegar pelo teclado.
- Segurar o campo de nome de uma requisição, pasta ou collection não inicia mais o arraste do item, então dá para selecionar o texto normalmente.
- Fazer pull com mesclagem num workspace git que não versiona ambientes não apaga mais os ambientes de quem os versiona.
- Trocar o ambiente ativo, abrir um flow sem editá-lo ou renomear o apelido do workspace não marca mais alterações para commit no Git.
- Importar um script k6 com muitos parênteses ou blocos aninhados não fecha mais o Alcy.
- Nos flows, os conectores entre blocos agora podem ficar retos: ao arrastar um bloco perto da altura do bloco ligado a ele, ele se alinha sozinho.
- No painel do Git, a seta para expandir só aparece nos arquivos cujas alterações dá para ver item por item, em vez de aparecer e sumir ao ser clicada.
- No Git, os nomes dos arquivos alterados (como Coleções e Ambientes) seguem o idioma da interface, em vez de aparecerem sempre em português.
- Localizar na resposta não perde mais os destaques das ocorrências nem deixa de avançar para o próximo resultado, inclusive dentro de blocos recolhidos.
- A lista de variáveis que aparece ao digitar `{{` não fecha mais quando a janela perde o foco, como ao abrir o histórico da área de transferência do Windows (Win+V) para colar algo.
- Na aba Scripts, rolar um script longo não esconde mais a escolha entre pré-requisição e pós-resposta nem a mensagem de erro: só o editor rola.
- As descrições das sugestões de autocomplete nos scripts de pré-requisição e pós-resposta seguem o idioma da interface.
- Nomes de variáveis, URLs e outros valores técnicos não recebem mais sublinhados do corretor ortográfico nos flows e nos editores de requisições, variáveis e mocks.
- Descartar alterações no Git atualiza na hora as requisições que estão abertas em abas, sem precisar fechá-las e abri-las de novo; edições ainda não salvas são mantidas.
- A aba de revisão do Git fecha sozinha depois de um commit, de um descarte, de restaurar uma versão do histórico ou de concluir ou cancelar uma mesclagem.
- Uma falha na interface não deixa mais a janela escura e travada: o Alcy percebe que ela parou de funcionar e a reinicia sozinho.
- Gravações HAR longas ou com respostas grandes não esgotam mais a memória nem deixam o app cada vez mais lento.

### Security

- Tokens, senhas e outros segredos digitados na autenticação de coleções, requisições e flows não vão mais para o git: ficam criptografados neste computador. Para compartilhar um segredo com o time, use uma variável de ambiente sensível.
- Esses segredos também ficam criptografados no histórico de envios e nas abas reabertas ao abrir o workspace, que antes os guardavam em texto na pasta do workspace.
- **Confiança em scripts**: scripts de coleções importadas e de workspaces abertos pela primeira vez só rodam depois que você confia neles. Até lá, as requisições são enviadas sem os scripts, e o Alcy mostra um cadeado na aba Scripts e avisa na resposta. Antes de confiar, dá para ver os scripts e os pacotes npm que eles vão baixar.
- **Arquivos do corpo**: uma requisição só envia arquivos (form-data ou binary) de dentro do workspace ou que você escolheu neste computador. Caminhos que chegam em coleções importadas ou pelo git ficam bloqueados até você escolher o arquivo de novo. Ao escolher um arquivo fora do workspace, o Alcy oferece copiá-lo para a pasta `files/`. Quem precisar pode liberar qualquer arquivo em Configurações › Segurança.
- **Salvar e exportar**: respostas, HAR, coleções, imagens, webclients, flows, relatórios e documentos só são gravados no lugar que você escolhe na janela de salvar. Nenhuma parte da interface consegue mais gravar esses arquivos em outro lugar sem passar por ela.
- **Importar**: coleções, flows, datasets de carga, imagens de documentos, certificados CA e o arquivo de dados do runner só são lidos de arquivos que você escolheu na janela de abrir ou arrastou para o Alcy.
- **Pastas de workspace**: o Alcy só lê e grava em pastas de workspaces que você abriu, criou ou escolheu. Confiar numa pasta para o git também só vale para essas pastas.
- Arquivos do corpo e arquivos `.proto` que apontam para uma pasta de rede (`\\servidor\pasta`) ficam bloqueados sem que o Alcy acesse o caminho, a menos que você tenha escolhido o arquivo. No Windows, só abrir esse caminho já enviava suas credenciais para o servidor.
- Bibliotecas usadas para ler JSON e tratar URLs e cookies foram atualizadas para versões com correções de segurança.

## [0.10.0] - 2026-11-10

### Added

- **Git**: inicie um histórico git no próprio workspace, com commits, branches, mesclagem item a item e histórico.
- **Posição do chat**: arraste o painel do agente pelo cabeçalho para a direita ou a parte de baixo da tela, ou para a esquerda, onde ele vira um módulo da barra lateral. A posição também pode ser escolhida em Configurações › Agente e fica salva.
- **Aparência "Padrão do sistema"**: em Configurações › Aparência, o Alcy pode seguir o tema claro ou escuro do sistema operacional.
- **Comentários no body JSON**: comente trechos do body com Ctrl+/ ou Ctrl+; (uma linha vira `//`, várias viram um bloco `/* */`).
- **Exemplos de requisição**: salve várias chamadas de uma mesma requisição, cada uma com seus parâmetros e a resposta esperada. 
- Exporte e importe flows em arquivos Alcy, mantendo as referências ou incorporando requisições e variáveis no próprio flow.
- Localizar e substituir nos editores de requisição: troque uma ocorrência ou todas de uma vez, inclusive só dentro do texto selecionado.

### Changed

- Pastas também podem ser exportadas no formato Alcy.
- Com um texto selecionado no editor, Ctrl+F já abre a busca procurando por ele.
- O menu de opções de um monitor de valores tem "Mencionar no chat", como as demais listas.
- Selecione um trecho da resposta e use "Compartilhar como imagem".
- Variáveis `{{nome}}` ficam mais fáceis de ler, selecionar e editar na URL, nos parâmetros e no body.
- Nos flows, um clique só seleciona o bloco; as configurações abrem com duplo clique ou pela opção "Gerenciar" do menu do bloco.
- Nas variáveis de um ambiente, a busca, "Adicionar variável" e os nomes das colunas ficam sempre visíveis no topo.
- Nos flows, os valores numéricos dos blocos, como o máximo de iterações do loop e a duração da espera, passam a aceitar variáveis.

### Fixed

- Copiar a resposta preserva a formatação exibida no Alcy.
- Nomes longos de variável não ultrapassam mais a caixa de descrição das sugestões no body.
- Nos flows, o campo de URL das requisições avulsas volta a ocupar a largura da linha, em vez de ficar espremido ao lado do método.
- Ao voltar para uma aba, a resposta continua onde você parou.
- No console, os detalhes de uma requisição mostram também o body enviado, junto dos headers.
- Ctrl+Z nos editores (body, scripts, query e variables) volta a desfazer colagens e linhas novas no Linux, e o histórico continua disponível depois de trocar de seção ou de aba.
- No Windows, Ctrl+F fora dos editores não abre mais a busca do navegador.
- A mensagem de commit e os demais campos de texto não mostram mais sugestões do navegador com o que já foi digitado.
