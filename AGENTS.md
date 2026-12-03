<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

<!-- LOVABLE:END -->

## Regra permanente: adaptar à Mobi e revisar antes de publicar

Decisão de Rafael em 06/11/2026. Esta regra vale para pedidos por nome de funcionalidade, código da especificação, link, captura de tela ou exemplo de outro site.

- Interprete a referência como objetivo funcional e comportamento de experiência. Desenvolva uma solução própria da Mobi, adaptando composição, textos, imagens, identidade, código, dados e operação. Não basta trocar cores de uma cópia literal.
- Use logo, paleta, tipografia, componentes e linguagem oficiais do projeto. Reutilize funções de busca, carrinho, preço, variantes e atendimento existentes; acrescente apenas o necessário.
- Utilize somente produtos, fotos, medidas, disponibilidade, condições comerciais e contatos reais da Mobi. Não transporte marcas, preços, avaliações, promessas ou serviços do site de referência.
- Planeje a adaptação para celular e computador. Preserve a função solicitada sem presumir que as dimensões e a disposição do concorrente sejam obrigatórias.
- Antes de implementar, leia as fichas pertinentes de `MOBI_ENGENHARIA_REVERSA_MADEIRAMADEIRA.md` e `MOBI_PAINEL_CONTROLE_ESPECIFICACAO.md`, quando disponíveis nos arquivos do projeto. Localize-as pelo nome; não suponha um caminho. Se faltar detalhe essencial, solicite apenas esse detalhe; não invente conteúdo nem bloqueie trabalho independente.
- Pedir uma funcionalidade ou citar um ID significa **ADAPTAR_MOBI**, inclusive nos modos VISUAL, FUNCIONAL e COMPLETO. Identifique os IDs pertinentes e descreva brevemente as adaptações relevantes.
- Desenvolva primeiro localmente ou em branch isolada do GitHub, criada a partir da base atual e verificada. Não faça commits na branch que publica produção para testar.
- Antes de enviar uma branch, confira suas automações. Se a branch disparar produção ou escrever dados reais, mantenha o trabalho local até isolar esses efeitos. Prévia de branch não é produção.
- Ambiente local também pode apontar para serviços reais: use dados de teste ou rascunhos isolados e não altere catálogo, preços ou configurações publicados durante testes sem autorização específica.
- Apresente prévia para celular e computador, validação, versão/commit quando houver, limitações e reversão. Diferencie planejado, implementado, validado, prévia e publicado.
- **Aplicar no site publicado, integrar uma PR na branch de produção ou promover um deployment exige aprovação explícita de Rafael para a versão apresentada.** Aprovar a ideia, dizer “pode fazer” ou pedir desenvolvimento autoriza construir, não publicar.
- Depois de receber aprovação de publicação para a mesma versão revisada, não peça a mesma aprovação novamente. Mudanças materiais posteriores devem ser apresentadas antes da aplicação.
- Campanhas devem poder ser desativadas ou revertidas por configuração/versionamento. Não restaurar banco inteiro nem apagar pedidos e alterações legítimas posteriores para voltar ao visual normal.
- Não acione execução autônoma de código ou publicação apenas porque um requisito foi selecionado no painel. Ativar uma capacidade pronta é diferente de desenvolver uma capacidade ausente.

Fluxo padrão: **entender a função → adaptar à Mobi → desenvolver localmente/branch → apresentar prévia → validar → Rafael aprovar a versão → aplicar → verificar.**

Esta decisão específica prevalece sobre orientações genéricas de publicação automática. Preserve as demais regras e procedimentos do repositório.

## Mobi storefront workflow

Follow [DEPLOYMENT.md](DEPLOYMENT.md) for every site change. It is the source of truth for this project and replaces generic deployment examples in `.agents/workflows/deploy.md`.

For clear, small requests, work directly: do not create a planning document, start multi-agent orchestration, run unrelated audits, or ask the user to operate GitHub/Vercel. Use one focused branch, the Vercel preview, and checks that match the change.

Keep visual changes separate from Supabase product data. For any requested price or installment change, record and compare the exact 10x value. Respect explicit approval gates, and never ask again after approval for the same reviewed version.

For the fast agent-side catalog lookup and data-edit route, follow [docs/supabase-catalog-access.md](docs/supabase-catalog-access.md). Use the connected Supabase integration; never commit credentials or service-role keys.

## Mobi — conferência documental antes de entregar

Decisão de Rafael em 09/11/2026: sempre retomar os documentos e conferir os detalhes antes de entregar uma etapa. A primeira prévia PM-01 foi rejeitada; não tratá-la como design homologado.

- Antes de implementar e novamente antes de entregar, reabrir `MOBI_PAINEL_CONTROLE_ESPECIFICACAO.md` e `MOBI_ENGENHARIA_REVERSA_MADEIRAMADEIRA (1).md` (nome canônico no texto: `MOBI_ENGENHARIA_REVERSA_MADEIRAMADEIRA.md`). Na máquina de origem estão em `C:/Users/rafap/OneDrive/Área de Trabalho/LOJA MOBI/.md/`. Em outro ambiente, localizar os anexos equivalentes. Se indisponíveis, declarar a lacuna; não alegar leitura.
- Conferir versão, módulo, IDs relacionados, dependências e aceite; manter uma matriz requisito → fonte → arquivo → evidência → pendência. Para PM-01, retomar [a conferência detalhada](docs/PM01_CONFERENCIA_DOCUMENTAL.md).
- Os originais prevalecem sobre resumos. A cópia do manifesto em `docs/referencias/` é referência versionada, não fonte de status real ou seleção de trabalho.
- Conferir separadamente aderência documental, aparência desktop/mobile e funcionamento. Compilação, testes e ausência de overflow não provam qualidade visual ou conformidade total.
- Rafael apontou excesso de vazios na prévia em 09/11/2026. Manter composição compacta: não reservar altura para linhas de texto ausentes, reduzir margens acumuladas entre título/subtítulo e ajustar cartões ao conteúdo. Preservar legibilidade e controles com toque de pelo menos 44 px; não interpretar compactação como fonte minúscula.
- Na mesma data Rafael reforçou: evitar aparência genérica, preservar a identidade da loja e pesquisar técnicas de UX/design. Priorizar a tarefa da Mobi (móveis, preço, imagem, fornecedor, curadoria) e os ativos oficiais. Não dar a módulos indisponíveis o mesmo peso de ações utilizáveis; mostrar limitações sem grandes cartões vazios e revelar explicações secundárias por expansão.
- Não confundir proposta com implementação, amostra com integração real, evidência da concorrente com status Mobi, nem URL de imagem com foto carregada.
- Adaptar à identidade e à operação Mobi. Desenvolver localmente ou em branch isolada; usar rascunhos/dados de teste; apresentar versão, prévia, validação, limites e reversão.
- Não publicar, promover deployment ou integrar em branch que publica produção sem Rafael aprovar explicitamente a versão apresentada. Aprovação anterior para a mesma versão não precisa ser repetida.

Para PM-02, retomar também [a conferência do editor de páginas e vitrines](docs/PM02_CONFERENCIA_DOCUMENTAL.md). A edição atual gera somente rascunhos locais da home; não confundir com configuração publicada, CMS completo ou criação automática das páginas da referência.

A ampliação PM-01 a PM-10 está registrada em [PM01_PM10_CONFERENCIA_DOCUMENTAL.md](docs/PM01_PM10_CONFERENCIA_DOCUMENTAL.md). Os dez módulos têm comportamento local e limites explícitos. O catálogo de 141 requisitos não equivale a 141 funções públicas implementadas; estado da referência, implementação e ativação continuam separados. Persistência remota, aplicação de configurações, papéis e auditoria individual seguem pendentes. Preservar rascunhos por ID, versões, detecção de base obsoleta e recuperação de consultas sem apagar edições.

## Realidade operacional Mobi — MM-P01

Decisão adicional de Rafael: antes de cada aplicação, abrir a MadeiraMadeira ao vivo e conferir o comportamento correspondente, cruzando a observação com a engenharia reversa. Registrar o que foi observado e eventuais barreiras; não alegar interação não testada. Essa conferência não autoriza copiar conteúdo nem alterar a operação da Mobi.

Rafael confirmou em 09/11/2026: **a Mobi não tem loja física**. Adaptar a página inicial ao atendimento online e à operação real; não criar visitação, mapa de unidade, showroom, retirada, aplicativo ou canais inexistentes. Região atendida não é endereço aberto ao público. O código de `moveis-nova-iguacu.tsx` já informa atendimento online sem endereço físico para visitação.

Toda aplicação nova precisa de ligação efetiva ao painel: campo suportado, rascunho, renderer de prévia, revisão, consumidor público e histórico. A prévia administrativa local não comprova integração com a home publicada. Seguir o [plano MM-P01](docs/MM-P01_PLANO_APLICACAO_MOBI.md), mantendo funções futuras e dados não confirmados como pendências. Trechos históricos sobre parcelamento, quantidade de botões móveis e rotação diária precisam ser confrontados com fonte/versão atuais, sem alterar regras comerciais por suposição.
