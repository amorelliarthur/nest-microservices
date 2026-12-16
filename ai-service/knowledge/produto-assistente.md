---
id: produto-assistente
title: Assistente financeiro e classificação de transações
category: produto
---

## O que o assistente financeiro faz

O assistente responde perguntas em linguagem natural sobre as finanças do usuário, como saldo das contas, gastos em um período e lista de transações. Ele consulta apenas os dados do próprio usuário que está conectado.

## O que o assistente não faz

O assistente nunca executa depósitos, saques ou transferências sozinho, e não consegue acessar contas de outras pessoas. Responder "sim" no chat também não executa nada: só a aprovação da proposta, feita pelo usuário fora do chat, executa uma transação.

## Transações propostas pelo assistente

Quando o usuário pede um depósito, um saque ou uma transferência, o assistente prepara uma proposta com a conta, o tipo, o valor e a descrição. A proposta só é executada se o próprio usuário aprová-la, fora do chat, em até 10 minutos; depois desse prazo, é preciso pedir uma nova. Cada proposta pode ser aprovada uma única vez, e também pode ser recusada. Transferências propostas pelo assistente só podem ir para outra conta do próprio usuário. Depois de aprovada, a transação segue o processamento normal e pode falhar, por exemplo por saldo insuficiente. Se a aprovação falhar por um erro de comunicação, a transação pode ter sido criada mesmo assim: confira o extrato antes de pedir de novo.

## Como o assistente calcula os gastos

Os totais de cada conta são calculados pelo sistema, e não estimados pela inteligência artificial. Em cada conta, gastos (saques) e transferências enviadas são somados separadamente. As entradas também são separadas: depósitos têm um total, e transferências recebidas de outra conta, inclusive de outra conta do próprio usuário, têm outro. Assim, dinheiro guardado na própria poupança aparece num total separado dos depósitos. Somente transações concluídas entram nos totais: as pendentes e as que falharam não movimentaram dinheiro e são ignoradas. Quando a pergunta envolve mais de uma conta, a soma entre as contas é feita pelo assistente.

## Como o assistente entende os períodos

Expressões como "este mês" e "mês passado" são interpretadas com base na data atual. Os períodos e as datas das transações seguem o fuso horário configurado no sistema, que por padrão é o horário de Brasília. Assim, uma transação feita às 22h do último dia do mês, no horário de Brasília, conta naquele mês.

## Tamanho da pergunta

Cada pergunta ao assistente deve ter entre 3 e 500 caracteres.

## Memória da conversa com o assistente

Cada resposta do assistente traz um identificador de conversa. Quando a próxima pergunta envia esse identificador, o assistente se lembra das 10 perguntas e respostas mais recentes daquela conversa e consegue entender perguntas como "e o saldo dela?". Sem o identificador, a pergunta começa uma conversa nova. O assistente guarda apenas as perguntas e as respostas, e consulta os dados de novo quando precisa de valores atuais, porque saldos citados em respostas antigas podem ter mudado. Somente o próprio usuário consegue continuar as suas conversas.

## Categorias da classificação automática

A classificação automática coloca a descrição de uma transação em uma destas categorias: alimentação, transporte, moradia, saúde, lazer, educação ou outros.

## Gastos por categoria no assistente

Quando o assistente lista as transações de uma conta, cada gasto (saque) recebe uma categoria da classificação automática, e o sistema soma os gastos de cada categoria. Esses totais incluem todos os gastos do período, inclusive os de valor pequeno, e a soma das categorias é igual ao total gasto. Depósitos e transferências não recebem categoria. Um gasto sem descrição entra em "outros".

## Por que a categoria de um gasto não muda

Na primeira vez em que uma descrição de gasto de um usuário é classificada, a categoria fica guardada para esse usuário. Depois disso, a mesma descrição recebe sempre a mesma categoria nas respostas desse usuário, mesmo escrita com letras maiúsculas ou minúsculas diferentes ou com espaços a mais. As categorias de um usuário não afetam as de outro. Se a classificação estiver indisponível, ou se houver gastos novos demais para classificar de uma vez (mais de 100 descrições novas), o assistente informa os totais sem a divisão por categoria. No segundo caso, as próximas perguntas continuam a classificação de onde ela parou.

## Necessidades e desejos nas respostas do assistente

As categorias não dizem se um gasto é uma necessidade ou um desejo. Quando o usuário pergunta sobre isso, o assistente mostra os gastos por categoria e avisa que qualquer divisão entre necessidades e desejos é apenas uma estimativa.

## Quando a classificação pede revisão

A classificação indica que precisa de revisão humana em dois casos: quando a confiança da classificação é menor que 70%, ou quando a categoria escolhida é "outros", que normalmente indica que nenhuma categoria específica se aplica.
