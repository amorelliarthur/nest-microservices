# Nest Microservices

![Node](https://img.shields.io/badge/node-24-green)
![NestJS](https://img.shields.io/badge/nestjs-11-red)
![Architecture](https://img.shields.io/badge/architecture-microservices-orange)
![Redis](https://img.shields.io/badge/redis-enabled-red)
![Prometheus](https://img.shields.io/badge/prometheus-enabled-orange)
![Grafana](https://img.shields.io/badge/grafana-dashboards-yellow)
![LLM](https://img.shields.io/badge/LLM-Gemini-blue)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

Arquitetura de microserviços em NestJS com gerenciamento de usuários, serviço financeiro e um assistente de IA com tool calling sobre os dados do usuário.

---

# Features

- Arquitetura de microserviços com NestJS
- API Gateway com proxy reverso e autenticação centralizada
- Autenticação com JWT e logout com blacklist
- Token interno assinado (ES256) entre os serviços: a identidade do usuário nunca vem de headers soltos
- Autorização por níveis (USER / ADMIN)
- Comunicação entre serviços via HTTP e eventos assíncronos (RabbitMQ)
- Validação de dados com class-validator e Zod (ai-service)
- Logging de requisições HTTP: em dev, detalhado no console (headers fora da allowlist como `[REDACTED]` e campos sensíveis do body mascarados em qualquer profundidade, inclusive dentro de arrays); fora de dev, só uma linha por requisição no stdout (método, caminho sem a query string, status e duração), sem escrita em disco, com a coleta dos logs a cargo da infraestrutura. Um campo do body é sensível quando o nome contém `senha`, `password`, `token`, `authorization`, `cookie`, `cpf`, `secret`, `apikey` ou `api_key`
- Logs padronizados com o `Logger` do NestJS em todos os serviços (níveis `log`, `warn`, `error` e `debug`, com o contexto da classe); `debug` e `verbose` só aparecem com `NODE_ENV=dev`
- Persistência com MongoDB (Mongoose) e PostgreSQL (TypeORM)
- Migrations com TypeORM
- Redis para cache, sessão, rate limiting e filas assíncronas
- Filas de transações com BullMQ
- Event-Driven Architecture entre user e financial services com RabbitMQ
- Testes unitários com Jest
- Observabilidade com Prometheus e Grafana (métricas de processo via prom-client)
- Serviço de IA (ai-service) com o LLM isolado atrás de uma porta própria (Ports & Adapters)
- Structured outputs validados com Zod, com retry enviando o erro de validação ao modelo
- Tool calling: assistente financeiro que consulta dados reais com verificação de dono da conta
- Defesas contra prompt injection: saídas restritas por schema e resultados de tools tratados como dados
- Resiliência a falhas do LLM com decorators: timeout, classificação de erros, retry com backoff exponencial e fallback de modelo
- Rate limit por usuário nas rotas que chamam o LLM (controle de custo), com o contador no PostgreSQL
- Respostas do assistente em streaming (Server-Sent Events), com citações numeradas enquanto o texto chega
- Métricas do LLM no Prometheus: chamadas, erros, tokens e latência por modelo
- Testes unitários e e2e do ai-service sem chamadas reais ao LLM (fakes), escritos antes da implementação

---

# Arquitetura

O sistema é dividido em microserviços independentes:

- **api-gateway** → ponto de entrada da aplicação (roteamento, proxy, autenticação e rate limiting)
- **auth-service** → autenticação, geração/validação de JWT e blacklist de tokens
- **user-service** → gerenciamento de usuários com cache Redis, publica e consome eventos via RabbitMQ
- **financial-service** → contas e transações financeiras com fila assíncrona (BullMQ), publica e consome eventos via RabbitMQ
- **ai-service** → IA aplicada ao backend: classificação de transações (structured output) e assistente financeiro com tool calling sobre o financial-service

A comunicação síncrona ocorre via **HTTP REST**, centralizada pelo gateway. A comunicação entre user-service e financial-service é **assíncrona via RabbitMQ** (Event-Driven Architecture), sem chamadas HTTP diretas entre os dois.

O ai-service consulta o financial-service **diretamente via HTTP** (tráfego interno, sem voltar pelo gateway), repassando o mesmo token interno que recebeu do gateway (`x-internal-token`). Veja [Modelo de confiança entre os serviços](#modelo-de-confiança-entre-os-serviços).

```
[ Client ]
     |
     v
[ API Gateway :3002 ]
  Rate Limit (Redis)
  Auth Middleware
     |
     +------> [ Auth Service :3001 ]
     |          JWT + Blacklist (Redis)
     |               |
     |               v
     |         [ User Service :3000 ]
     |           Cache (Redis)
     |               |
     |               v
     |            MongoDB
     |
     +------> [ Financial Service :3004 ] <----+
     |          Queue (Redis + BullMQ)         |  tools (HTTP interno,
     |               |                         |  x-internal-token)
     |               v                         |
     |           PostgreSQL                    |
     |                                         |
     +------> [ AI Service :3006 ] ------------+
                Guard (x-internal-token)
                     |
                     v
              [ Gemini (LLM) ]

  Eventos assíncronos via RabbitMQ:

  [ User Service ] --user.created--> [ Financial Service ]
       (publica)                          (consome → cria conta CHECKING)

  [ Financial Service ] --transaction.completed--> [ User Service ]
       (publica)                                       (consome → atualiza lastTransactionAt)
```

---

# Tecnologias utilizadas

- Node.js + NestJS
- TypeScript
- JWT (jsonwebtoken)
- Axios / @nestjs/axios
- MongoDB / Mongoose
- PostgreSQL / TypeORM
- Redis / ioredis / BullMQ
- RabbitMQ / amqplib (@nestjs/microservices)
- class-validator / class-transformer
- Prometheus / prom-client
- Grafana
- Docker
- Google Gemini (@google/genai)
- Zod (validação de entrada, de saída do LLM e de respostas entre serviços)

---

# Estrutura dos Serviços

Cada microserviço segue uma organização padrão baseada em Clean Architecture:

```
src/
├── common/
│   ├── guards/         → autorização (admin, owner-or-admin)
│   ├── interceptors/   → logging HTTP
│   ├── middlewares/    → autenticação (gateway)
│   ├── redis/          → RedisService
│   ├── queue/          → QueueService + Worker (financial, BullMQ)
│   └── rabbitmq/        → RabbitMQService (publisher) + Consumers (publica/consome eventos)
├── <dominio>/
│   ├── dto/            → validação de entrada
│   ├── schemas/        → modelos Mongoose (MongoDB)
│   ├── entities/       → entidades TypeORM (PostgreSQL)
│   ├── *.controller.ts → entrada HTTP
│   ├── *.service.ts    → regras de negócio
│   └── *.module.ts     → módulo NestJS
├── app.module.ts
└── main.ts
```

O ai-service usa uma divisão em camadas mais explícita, separando regras de negócio dos detalhes de infraestrutura:

```
src/
├── llm/            → porta LlmProvider, adapter Gemini, structured output, retry e fallback
├── financial/      → porta FinancialClient, adapter HTTP, verificação de dono
├── assistant/      → tools, registry e loop do agente
├── transactions/   → classificação de transações
└── shared/         → guard de usuário, pipes Zod, clock, sleep
    (cada módulo: domain/ → application/ → infra/ → presentation/)
```

---

## API Gateway

Responsabilidades:

- Ponto único de entrada da aplicação
- Roteamento de requisições para os serviços
- Proxy reverso com `http-proxy-middleware`
- Autenticação centralizada via JWT
- Rotas públicas: `POST /auth/login`, `POST /user` e `POST /auth/logout`
- Rate limiting por IP com Redis, usando o IP da conexão (o `x-forwarded-for` enviado pelo cliente é ignorado)
- Repasse da identidade do usuário no token interno assinado pelo auth (`x-internal-token`)
- Descarte de headers internos enviados pelo cliente (`x-user-*`, `x-internal-token`, `x-gateway-secret`, `x-service-token`) em todas as rotas
- Bloqueio da rota interna `POST /user/authenticate`, que responde `404` e nunca é repassada

Rotas expostas:

- `/auth/*` → encaminha para auth-service
- `/user/*` → encaminha para user-service (exceto `/user/authenticate`)
- `/financial/*` → encaminha para financial-service
- `/ai/*` → encaminha para ai-service (o prefixo `/ai` é removido)

## Auth Service

Responsabilidades:

- Login/Logout de usuários
- Validação de token JWT
- Comunicação com user-service para autenticação, identificando-se com um token de serviço (`x-service-token`)
- Blacklist de tokens no Redis (logout real)
- Emissão do token interno (ES256) para o gateway em `POST /internal/validate`, protegida por segredo compartilhado

## User Service

Responsabilidades:

- Cadastro de usuários com validação de CPF
- Reativação automática de usuário deletado
- Consulta, atualização e exclusão lógica (soft delete com `deletedAt`)
- Autorização por role (ADMIN) e por dono do recurso
- Cache de usuários por ID com Redis (TTL 5 minutos)

## Financial Service

Responsabilidades:

- Criação e gerenciamento de contas (corrente e poupança)
- No máximo uma conta ativa de cada tipo por usuário, garantido também no banco por um índice único parcial (`user_id`, `type` com `active = true`): de duas criações simultâneas, a segunda recebe `409`
- Depósitos, saques e transferências com transações atômicas
- Conta destino (`targetAccountId`) aceita só em transferências: num depósito ou saque, o pedido responde `400` sem ser gravado
- Controle de saldo com pessimistic lock
- Extrato de transações por conta
- Processamento assíncrono de transações via fila BullMQ + Redis
- Toda transação fica registrada com seu status (`PENDING`, `COMPLETED` ou `FAILED`); as que falham guardam o motivo, consultável em `GET /transactions/:id`
- Nenhuma transação fica `PENDING` para sempre: uma rotina encerra como `FAILED` as que continuam pendentes depois de 10 minutos

## AI Service

Responsabilidades:

- Classificar a descrição de uma transação em uma categoria fixa (structured output)
- Responder perguntas em linguagem natural sobre as finanças do próprio usuário (tool calling)
- Lembrar as trocas anteriores de uma conversa (memória de conversa no PostgreSQL)
- Entregar a resposta em pedaços, conforme o modelo escreve (streaming com Server-Sent Events)
- Propor depósitos, saques e transferências que só são executados com a aprovação do usuário (human-in-the-loop)
- Isolar o provedor de LLM atrás da porta `LlmProvider`, permitindo trocar de modelo ou provedor sem alterar regras de negócio

### Como funciona o tool calling

```
pergunta → modelo ──(pede tools?)──não──▶ resposta final
              ▲            │
              │           sim
              │            ▼
              └── resultados ◀── executa as tools com o userId da requisição
```

Tools disponíveis (nenhuma movimenta dinheiro):

| Tool                  | Descrição                                                                   |
| --------------------- | --------------------------------------------------------------------------- |
| `list_accounts`     | Lista as contas do usuário com tipo e saldo                                 |
| `get_balance`       | Saldo de uma conta do usuário                                               |
| `list_transactions` | Extrato de transações concluídas, filtrado por período e tipo, com totais calculados em código e gastos por categoria |
| `search_knowledge`  | Busca trechos da base de conhecimento sobre o produto e educação financeira |
| `propose_transaction` | Grava uma proposta de depósito, saque ou transferência entre as contas do próprio usuário, sem executá-la |

### Decisões de segurança e confiabilidade

- **O modelo nunca escolhe o usuário:** o `userId` vem da requisição autenticada; qualquer `userId` enviado pelo modelo é descartado pelo schema
- **Verificação de dono:** todo `accountId` pedido pelo modelo é conferido contra as contas do usuário; contas alheias retornam "não encontrada", sem revelar que existem
- **Validação de tudo que vem do modelo:** argumentos das tools e respostas estruturadas passam por Zod antes de qualquer uso
- **Contas no código, não no modelo:** totais são somados em centavos e enviados prontos, separando gastos de transferências enviadas e depósitos de transferências recebidas (a entrada de uma transferência, que o financial grava como depósito, é reconhecida pela conta de origem)
- **Categorias estáveis:** cada gasto recebe uma categoria da classificação automática, e os totais por categoria são somados em código e incluem todos os gastos do período. A categoria de cada descrição fica guardada no banco `ai` (tabela `transaction_categories`), separada por usuário, então a mesma descrição recebe sempre a mesma categoria para aquele usuário, sem chamar o modelo de novo. A classificação de um usuário nunca afeta a de outro. Só descrições novas vão ao modelo, numa chamada para cada lote de até 50, e cada lote é gravado assim que dá certo. Se a classificação falhar, o extrato continua disponível, sem a divisão por categoria
- **Prompt injection:** a saída da classificação é restrita a um enum, e resultados de tools são tratados como dados, nunca como instruções
- **O modelo não movimenta dinheiro:** ele só propõe transações; a execução depende de uma requisição do próprio usuário. Veja [Transações com aprovação do usuário](#transações-com-aprovação-do-usuário-human-in-the-loop)
- **Limites de custo:** tamanho máximo das perguntas, no máximo 50 transações por resposta, limite de 5 iterações no loop do agente e, na categorização, no máximo 100 descrições novas por chamada da tool, cada uma cortada em 200 caracteres. Acima disso, a resposta vem sem a divisão por categoria, e as próximas perguntas continuam a classificação de onde ela parou
- **Erros do modelo:** respostas inválidas ou loops não concluídos retornam `502`, sem expor detalhes internos ao cliente

### Resiliência a falhas do provedor de LLM

O provider de LLM é montado como uma cadeia de decorators, todos implementando a mesma porta `LlmProvider`. Quem usa o LLM (a classificação e o assistente) não percebe a diferença:

```
FallbackLlmProvider
 ├── RetryingLlmProvider → MeteredLlmProvider → GeminiProvider (modelo principal)
 └── RetryingLlmProvider → MeteredLlmProvider → GeminiProvider (modelo reserva, opcional)
```

- **Timeout:** cada chamada ao Gemini é cancelada depois de `GEMINI_TIMEOUT_MS` (padrão 20 segundos). O prazo vale para cada tentativa, e o timeout conta como erro temporário: entra no retry e no fallback. Com 3 tentativas por modelo e 2 modelos, o pior caso de uma chamada fica em cerca de 2 minutos, mais as esperas do retry
- **Classificação de erros:** `429`, `5xx`, falhas de rede e timeout são temporários; `400`, `401`, `403` e `404` são permanentes
- **Retry:** até 3 tentativas por modelo, com backoff exponencial e jitter, apenas para erros temporários
- **Fallback:** se o modelo principal esgotar as tentativas, o modelo reserva assume; erros de configuração (como um modelo inexistente) não acionam o fallback, para não ficarem escondidos
- **Resposta ao cliente:** `503` para indisponibilidade temporária e `502` para falhas permanentes, sem expor detalhes do provedor
- **Logs:** falhas temporárias são registradas como `WARN`; falhas permanentes, que exigem ação (modelo ou chave inválidos), como `ERROR`

### Métricas do LLM

O `MeteredLlmProvider` fica dentro do retry, então cada tentativa, de cada modelo, é medida. As métricas saem no `GET /metrics` do ai-service, junto com as métricas padrão do Node.js:

| Métrica                           | Labels                | O que mede                                              |
| --------------------------------- | --------------------- | ------------------------------------------------------- |
| `ai_llm_requests_total`           | `provider`, `outcome` | Chamadas ao modelo                                       |
| `ai_llm_request_duration_seconds` | `provider`, `outcome` | Duração de cada chamada (histograma)                    |
| `ai_llm_tokens_total`             | `provider`, `type`    | Tokens de entrada (`input`) e de saída (`output`)       |

- **`provider`:** o modelo, como `gemini:gemini-3.5-flash-lite`
- **`outcome`:** `success`, `retryable_error` (temporário, inclusive timeout), `permanent_error`, `unexpected_error` (um erro que não veio do provedor, ou seja, um bug) ou `cancelled` (stream interrompido porque o cliente desconectou)
- **Tudo que chama o LLM entra na conta:** a classificação, o assistente e as classificações em lote que o `list_transactions` dispara
- **Rota pública:** o `/metrics` é a única rota com o decorator `@Public()`, que a libera do guard global do token interno. Ela não expõe dados de usuários

### Rate limit por usuário

`POST /ai/assistant/ask`, `POST /ai/assistant/ask/stream` e `POST /ai/transactions/classify` chamam o LLM e dividem um mesmo limite por usuário: `AI_RATE_LIMIT_MAX_REQUESTS` requisições (padrão 30) a cada `AI_RATE_LIMIT_WINDOW_SECONDS` segundos (padrão 3600).

- **Acima do limite:** `429` com o header `Retry-After` (segundos até a janela acabar), sem chamar o modelo
- **Quem é contado:** o usuário do token interno, verificado antes da contagem. Requisições sem token recebem `401` e não contam
- **O que conta:** toda requisição autenticada a essas rotas, inclusive as recusadas depois da contagem (corpo inválido, conversa de outro usuário ou falha do modelo). Um cliente com erro pode gastar a cota sem chegar ao modelo
- **Fora do limite:** a aprovação e a recusa de propostas, que nunca chamam o modelo
- **Contador no PostgreSQL:** tabela `user_rate_limits` do banco `ai`, com janela fixa calculada pelo relógio do PostgreSQL. A soma é atômica (`INSERT ... ON CONFLICT`), então requisições simultâneas e várias instâncias do serviço dividem a mesma contagem. As janelas antigas do usuário são apagadas na requisição seguinte dele

### Retry das etapas do agente

Cada chamada de tool é uma etapa do loop do agente. Quando o financial-service falha de forma temporária, a etapa é repetida antes de o erro chegar ao modelo:

- **Falhas temporárias:** rede, timeout, `429` e `5xx`. Falhas permanentes (`400`, `401`, `403`, `404` ou uma resposta fora do formato esperado) e conta de outro usuário não são repetidas
- **Tentativas:** até 3 por etapa, com backoff exponencial (300ms e 600ms) e jitter. As etapas repetidas só leem dados do financial, então repetir é seguro. A criação da transação, na aprovação de uma proposta, nunca é repetida
- **Logs:** cada nova tentativa é registrada como `WARN`; só a falha definitiva vira `ERROR`, e o modelo recebe a mensagem genérica "Financial service is unavailable"

### Ingestão da base de conhecimento

Os documentos em `ai-service/knowledge/*.md` são divididos em trechos (um por seção), transformados em embeddings e gravados na tabela `knowledge_chunks` do banco `ai`:

```bash
cd ai-service && npm run migrate:up && npm run ingest
```

- **Incremental:** só gera embeddings para trechos novos ou alterados (comparando o hash do conteúdo); trechos sem mudança são mantidos e seções removidas dos documentos são apagadas do banco. Rodar de novo sem alterações não chama o provedor de embeddings
- **Troca de modelo:** se `GEMINI_EMBEDDING_MODEL` mudar, todos os trechos são reprocessados
- **Dimensões:** antes de ingerir, `EMBEDDING_DIMENSIONS` é conferido contra a coluna `embedding` do banco; mudar esse valor exige uma nova migration e uma re-ingestão completa
- **Falhas não gravam nada:** um documento inválido ou uma falha do provedor interrompem a ingestão antes de qualquer gravação

### Base de conhecimento (RAG)

Para perguntas sobre como o sistema funciona ou sobre conceitos financeiros, o assistente consulta uma base de conhecimento própria em vez de responder com o conhecimento geral do modelo.

- **Documentos:** `ai-service/knowledge/` traz o manual do produto (`produto-*`: contas, transações e o próprio assistente) e textos de educação financeira (`educacao-*`: orçamento e reserva de emergência). Eles descrevem somente comportamentos que o código realmente aplica: ao mudar uma regra do sistema, o documento correspondente é atualizado
- **Busca:** a pergunta vira um embedding e é comparada aos trechos por distância de cosseno no pgvector, com índice HNSW. A busca pode ser filtrada por categoria (`produto` ou `educacao`) e devolve no máximo 4 trechos
- **Limite de distância:** trechos acima de `KNOWLEDGE_MAX_DISTANCE` (padrão `0,35`) são descartados. O valor foi medido com o `knowledge:probe`: as respostas certas ficaram até `0,289` e as perguntas sem resposta na base a partir de `0,411`
- **Tool `search_knowledge`:** o assistente responde sobre o produto apenas com o que a base devolve. Se nada relevante for encontrado, a tool avisa explicitamente e o assistente diz que não encontrou a informação, sem completar com conhecimento geral

Para medir a qualidade da busca com as perguntas de `ai-service/evaluation/knowledge-questions.json` (mostra, para cada pergunta, os trechos mais próximos e suas distâncias, sem aplicar o limite):

```bash
cd ai-service && npm run knowledge:probe
```

### Memória de conversa

Cada resposta de `POST /ai/assistant/ask` traz um `conversationId`. Enviá-lo junto com a próxima pergunta continua a mesma conversa:

```json
POST /ai/assistant/ask
{
  "question": "E o saldo dela?",
  "conversationId": "1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b"
}
```

- **O que é guardado:** só a pergunta e a resposta final de cada troca, nas tabelas `conversations` e `conversation_turns` do banco `ai`. Resultados de tools não são guardados: saldos e extratos antigos não voltam ao modelo como se fossem atuais, e o prompt manda consultar as tools de novo para valores atuais
- **Contexto limitado:** o modelo recebe as 10 trocas mais recentes antes da pergunta nova, para o custo em tokens não crescer sem limite
- **Dono da conversa:** a conversa pertence ao usuário que a começou. Um `conversationId` de outro usuário, ou inexistente, responde `404` antes de qualquer chamada ao modelo, sem revelar se a conversa existe. Um `conversationId` que não é um UUID responde `400`
- **Só respostas concluídas:** a troca é gravada depois que a resposta fica pronta; uma pergunta que falha não entra na memória

### Transações com aprovação do usuário (human-in-the-loop)

O assistente pode preparar depósitos, saques e transferências, mas nunca os executa. Quem executa é o usuário, aprovando a proposta:

```
"Transfira R$ 300 para a poupança"
   → propose_transaction confere as contas e grava a proposta (PENDING, 10 minutos)
   → a resposta traz a proposta em "proposals"
   → o usuário aprova: POST /ai/assistant/proposals/:id/confirm
   → o ai-service cria a transação no financial com o token do usuário
```

Resposta (resumida) do `POST /ai/assistant/ask`:

```json
{
  "conversationId": "1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b",
  "answer": "Preparei a transferência de R$ 300,00 da conta corrente para a poupança. Ela só será feita depois da sua aprovação.",
  "sources": [],
  "proposals": [
    {
      "id": "9c5b94b1-35ad-49bb-b118-8e8fc24abf80",
      "type": "TRANSFER",
      "amount": 300,
      "accountId": "<id-da-conta-corrente>",
      "targetAccountId": "<id-da-poupanca>",
      "description": null,
      "expiresAt": "2026-12-11T15:10:00.000Z"
    }
  ],
  "toolsUsed": ["list_accounts", "propose_transaction"]
}
```

- **Só o usuário aprova:** a aprovação é uma requisição autenticada do próprio usuário. Um "sim" no chat não executa nada, e o prompt proíbe o modelo de dizer que a transação foi feita
- **Destino só do usuário:** as duas contas de uma transferência precisam ser do próprio usuário, e são conferidas de novo na aprovação. Assim, nem um prompt injection consegue preparar um envio para terceiros. Contas de outras pessoas respondem "não encontrada", como nas outras tools
- **Executa o que foi gravado:** a aprovação não tem corpo. Conta, tipo, valor (guardado em centavos) e descrição vêm da proposta na tabela `transaction_proposals` do banco `ai`
- **Uso único e prazo:** a proposta vale 10 minutos, medidos com o relógio do PostgreSQL. Ela passa de `PENDING` para `EXECUTING` num único `UPDATE` condicional, então de duas aprovações simultâneas só uma executa. Depois disso, a proposta termina como `EXECUTED` (com o `transactionId` do financial) ou `FAILED`
- **Sem retry na criação:** depois de um timeout ou `5xx`, a transação pode ter sido criada. Por isso a criação nunca é repetida: a proposta vira `FAILED`, a falha é registrada como `ERROR` e o cliente recebe `502` com a orientação de conferir o extrato antes de pedir de novo
- **Recusa:** `POST /ai/assistant/proposals/:id/reject` descarta uma proposta pendente

Respostas das rotas de aprovação:

| Situação                                                  | Status |
| --------------------------------------------------------- | ------ |
| Aprovada: `{ proposalId, status: "EXECUTED", transactionId }` | `200`  |
| Recusada: `{ proposalId, status: "REJECTED" }`              | `200`  |
| Proposta inexistente ou de outro usuário                  | `404`  |
| Proposta já usada, recusada, expirada ou com conta indisponível | `409`  |
| Falha ao criar a transação no financial                   | `502`  |
| Financial indisponível ao conferir as contas (a proposta continua pendente) | `503`  |

A transação aprovada nasce `PENDING` no financial e é processada pela fila, como qualquer outra: o resultado (inclusive "Saldo insuficiente") aparece em `GET /financial/transactions/:id`.

### Respostas em stream (Server-Sent Events)

`POST /ai/assistant/ask/stream` recebe o mesmo corpo de `POST /ai/assistant/ask` (`question` e, opcionalmente, `conversationId`) e devolve a resposta em `text/event-stream`, conforme o modelo escreve. A rota `/ask` continua igual.

```
event: tool
data: {"name":"list_accounts"}

event: text
data: {"text":"Você tem"}

event: text
data: {"text":" R$ 1.500,50 na conta corrente."}

event: done
data: {"conversationId":"1b4e28ba-...","answer":"Você tem R$ 1.500,50 na conta corrente.","sources":[],"proposals":[],"toolsUsed":["list_accounts"]}
```

| Evento  | Quando                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------- |
| `tool`  | O assistente vai consultar uma tool. Só o nome sai; os resultados nunca vão para o cliente              |
| `text`  | Um pedaço da resposta, com as citações já numeradas                                                      |
| `reset` | O texto recebido até aqui era de uma etapa que acabou chamando tools: o cliente deve descartá-lo         |
| `done`  | Fim da resposta, com o mesmo corpo de `POST /ai/assistant/ask`. O `answer` dele é a resposta completa    |
| `error` | Falha depois do início do stream, com `statusCode` e a mesma mensagem genérica das outras rotas         |

- **Só a resposta final sai em pedaços:** as etapas de tools rodam como em `/ask` e só avisam o nome da tool
- **Citações nunca saem cruas:** uma citação pode chegar do modelo dividida entre dois pedaços. O trecho que ainda pode ser uma citação fica guardado até se completar, então o cliente recebe `[1]`, nunca `[produto-transacoes#...]`. Citações de fontes inventadas são removidas, como em `/ask`
- **Erros antes do primeiro evento** (`400`, `401`, `404` de conversa alheia e `429`) saem como status HTTP normal, em JSON
- **Retry e fallback só antes do primeiro pedaço:** depois que o texto começou a chegar, repetir duplicaria a resposta. Uma falha no meio vira um evento `error` (`503` para falha temporária, `502` para permanente, `500` para erro inesperado), sem detalhes do provedor
- **Cliente desconectou:** a chamada ao modelo é cancelada, e a métrica registra `cancelled`
- **Memória:** a troca só é gravada depois do `done`. Uma resposta interrompida (erro ou desconexão) não entra na conversa
- **Gateway:** o proxy repassa os eventos conforme chegam, sem segurar a resposta. Isso foi conferido com o Gemini real atrás de um proxy com a mesma configuração do gateway

### Citações

O assistente cita os trechos da base que usou. No texto, cada citação aparece como um número entre colchetes (`[1]`, `[2]`), e o campo `sources` da resposta lista o documento e a seção de cada número:

```json
{
  "conversationId": "1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b",
  "answer": "Não, transferências para a mesma conta são recusadas [1].",
  "sources": [
    {
      "id": 1,
      "document": "Transações",
      "section": "Transferência para a mesma conta"
    }
  ],
  "toolsUsed": ["search_knowledge"]
}
```

- **Só fontes reais:** apenas trechos devolvidos pela busca naquela pergunta podem ser citados. Citações de qualquer outra fonte são removidas da resposta e registradas em log como `WARN`, para monitorar fontes inventadas pelo modelo
- **Numeração:** a ordem segue a primeira aparição no texto, e a mesma fonte citada de novo reaproveita o número
- **Sem citações:** respostas que não usam a base (como as de saldo e extrato) vêm com `sources: []`

### Limitações conhecidas

- Os períodos seguem um único fuso para todos os usuários (`AI_TIMEZONE`, padrão `America/Sao_Paulo`): um usuário em outro fuso vê os dias desse fuso
- A memória da conversa envia ao modelo só as 10 trocas mais recentes; as anteriores continuam gravadas, mas o modelo não as vê
- As conversas ficam guardadas sem prazo de expiração, e hoje não há rota para apagá-las
- Uma proposta `FAILED` pode ter virado transação no financial (falha depois do envio). O ai-service não confere isso sozinho: o usuário precisa olhar o extrato
- Uma proposta presa em `EXECUTING` (o processo caiu entre a aprovação e a resposta do financial) não volta a `PENDING` nem é encerrada automaticamente
- Propostas pendentes expiradas continuam na tabela com status `PENDING`; elas apenas não podem mais ser aprovadas
- A primeira classificação de uma descrição fica guardada para sempre: se ela estiver errada, hoje não há como corrigi-la pela API
- As categorias não dizem se um gasto é necessidade ou desejo; o assistente apresenta essa divisão como estimativa
- Na categorização, só os primeiros 200 caracteres de cada descrição contam: descrições iguais até esse ponto recebem a mesma categoria
- As citações garantem que toda fonte exibida é real, mas não que toda frase tenha fonte
- O fallback usa outro modelo do mesmo provedor e não protege contra uma indisponibilidade geral do Gemini
- O rate limit conta requisições, não tokens: uma pergunta que usa várias tools (e várias classificações em lote) custa o mesmo que uma pergunta simples. As métricas de tokens mostram o custo real
- O timeout cobre só a geração de texto; as chamadas de embeddings (busca na base e ingestão) continuam sem prazo
- Em stream, o `GEMINI_TIMEOUT_MS` vale para a resposta inteira de cada chamada, não para o intervalo entre pedaços: uma resposta que demore mais que isso é cortada e termina com um evento `error`
- O `/metrics` do ai-service também é alcançável pelo gateway em `/ai/metrics`, por qualquer usuário autenticado. As métricas não têm dados de usuários, mas mostram os modelos usados e o volume de tokens
- O token interno vale 2 minutos: uma pergunta que demore mais que isso (por exemplo, com retries do LLM em várias iterações) recebe `401` do financial no meio do loop, e a tool devolve erro ao modelo

---

# Redis — Casos de uso

O Redis é utilizado em 4 contextos diferentes no projeto, cada um com uma responsabilidade clara.

## 1. Rate Limiting — API Gateway

Limita o número de requisições por IP para proteger a API de abusos.

```
Requisição chega no gateway
  → incrementa contador no Redis (chave: rate_limit:<ip>)
  → primeira requisição: define TTL de 60 segundos
  → contador <= 100: passa normalmente
  → contador > 100: retorna 429 Too Many Requests
  → após 60 segundos: contador zera automaticamente
```

**Configuração:** 100 requisições por IP a cada 60 segundos.

**Identificação do cliente:** o IP vem da própria conexão TCP. O header `x-forwarded-for` é ignorado, porque é enviado pelo cliente: trocar o valor a cada requisição criaria um contador novo e anularia o limite, inclusive a proteção contra força bruta no `POST /auth/login`.

**Limitação conhecida:** o gateway assume que é a borda da aplicação, sem proxy na frente. Atrás de um load balancer, todas as conexões chegariam do IP do proxy e todos os clientes dividiriam o mesmo contador. Nesse caso, seria preciso confiar só no valor que o proxy acrescenta ao fim do `x-forwarded-for` (o `trust proxy` do Express) e deixar o gateway acessível somente pelo proxy.

## 2. Sessão / Blacklist de Tokens — Auth Service

Invalida tokens JWT antes de expirarem naturalmente, permitindo logout real.

```
POST /auth/logout (token no header)
  → auth-service verifica se o token é válido
  → calcula o tempo restante de expiração (TTL)
  → salva o token no Redis com esse TTL (chave: blacklist:<token>)
  → retorna 204 No Content

Próxima requisição com o mesmo token:
  → gateway chama /internal/validate
  → auth-service consulta Redis antes de verificar a assinatura
  → token encontrado na blacklist → retorna 401 Unauthorized
  → token expira → Redis remove automaticamente
```

## 3. Cache — User Service

Evita consultas desnecessárias ao MongoDB para buscas frequentes por ID.

```
GET /user/:id
  → verifica Redis (chave: user:<id>)
  → HIT: retorna do cache sem bater no MongoDB
  → MISS: busca no MongoDB → salva no Redis (TTL: 5 min) → retorna

PATCH /user/:id
  → atualiza no MongoDB
  → invalida o cache (del user:<id>)

DELETE /user/:id
  → soft delete no MongoDB
  → invalida o cache (del user:<id>)
```

**TTL:** 5 minutos. Cache invalidado automaticamente em updates e deletes.

## 4. Fila Interna (BullMQ) — Financial Service

Processa transações financeiras em background, retornando resposta imediata ao cliente. Essa fila é interna ao financial-service — não envolve comunicação com outros serviços.

```
POST /transactions
  → grava a transação no PostgreSQL com status: 'PENDING'
  → enfileira o job no Redis via BullMQ (o job leva só o id da transação)
  → retorna { transactionId, jobId, status: 'PENDING' } imediatamente
  → se não conseguir enfileirar: marca como 'FAILED' e responde com o erro; se nem o 'FAILED'
    for gravado, registra um ERROR e a transação fica para a rotina de PENDING antigas

Background (Worker):
  → pega o job da fila
  → trava a transação gravada e processa (com transação atômica)
  → salva com status: 'COMPLETED'
  → transação que já não está PENDING é ignorada: um job repetido não movimenta o saldo duas vezes
  → falha de regra de negócio (ex.: saldo insuficiente): 'FAILED' com o motivo, sem novas tentativas
  → falha temporária (banco, rede): tenta mais 2 vezes (backoff exponencial: 1s, 2s);
    esgotadas as tentativas, 'FAILED' com a mensagem genérica "Não foi possível processar a transação"
  → log de cada falha: WARN quando o job ainda será repetido (com a tentativa, ex.: 1/3);
    ERROR só na falha definitiva (regra de negócio, job inválido ou tentativas esgotadas)

Rotina de PENDING antigas (a cada 1 minuto):
  → marca como 'FAILED', com a mensagem genérica, as transações PENDING criadas há mais de 10 minutos
  → cobre o que não passa pelo worker: job travado descartado pelo BullMQ, job perdido no Redis
    ou banco fora do ar ao gravar o 'FAILED' (na última tentativa ou depois de falhar o enfileiramento)
  → o saldo não muda: se o worker pegar o job depois, a transação já não está PENDING e é ignorada
  → registra um WARN com a quantidade de transações encerradas
  → o prazo é calculado com o relógio do PostgreSQL, o mesmo que preenche o created_at;
    como a coluna guarda o instante (timestamptz), o prazo não muda com o fuso do servidor
    do financial nem com o timezone do PostgreSQL

GET /transactions/:id
  → status da transação e, se 'FAILED', o motivo (failureReason)
```

**Limitação conhecida:** uma transação que não passa pelo worker pode levar até cerca de 11 minutos para virar `FAILED` (o prazo de 10 minutos mais o intervalo da rotina). E, se a fila atrasar a ponto de um job esperar mais de 10 minutos para começar, a transação é encerrada como `FAILED` sem movimentar o saldo, e o pedido precisa ser refeito. A rotina roda em todas as instâncias do serviço; como ela só altera transações `PENDING`, as execuções simultâneas não conflitam. A varredura usa um índice parcial em `created_at` que guarda só as transações `PENDING`.

**Deploy:** aplique as migrations antes de subir esta versão. Jobs enfileirados no formato antigo (com a transação inteira no job, sem `transactionId`) são recusados pelo worker sem tocar em nenhuma transação, e o pedido se perde: esvazie a fila antes do deploy.

**Datas com fuso:** a migration que passa `created_at` e `updated_at` para `timestamptz` converte as datas existentes como UTC, o fuso em que o PostgreSQL as gravou. Ela só roda com a sessão em UTC (fora disso, aborta sem alterar nada) e, assim, apenas troca o tipo da coluna, sem reescrever a tabela.

---

# RabbitMQ — Event-Driven Architecture entre serviços

Enquanto o BullMQ resolve o processamento assíncrono **dentro** do financial-service, o RabbitMQ resolve a comunicação **entre** user-service e financial-service — sem nenhuma chamada HTTP direta entre eles. Cada serviço publica eventos sem saber quem vai consumir, e reage a eventos de outros serviços de forma independente.

Duas filas, cada uma com um sentido de comunicação:

## 1. `users_queue` — user-service publica, financial-service consome

```
POST /user (cadastro)
  → user-service cria o usuário no MongoDB
  → publica o evento "user.created" { userId, nome, email }
  → retorna 201 imediatamente

financial-service consome "user.created":
  → cria automaticamente uma conta CHECKING para esse userId
  → se a conta já existir, ignora o erro sem quebrar o consumer
```

## 2. `transactions_queue` — financial-service publica, user-service consome

```
Worker do BullMQ conclui o processamento de uma transação
  → financial-service publica o evento "transaction.completed" { userId, accountId, type, amount }

user-service consome "transaction.completed":
  → atualiza o campo lastTransactionAt do usuário no MongoDB
```

Painel de administração do RabbitMQ disponível em `http://localhost:15672` (usuário/senha padrão: `guest`/`guest`).

---

# Observabilidade — Prometheus e Grafana

Cada serviço expõe um endpoint `/metrics` usando `prom-client`, coletando
métricas padrão do Node.js (CPU, memória, event loop, garbage collection).
O Prometheus coleta essas métricas periodicamente e o Grafana as exibe em dashboards.

## Arquitetura

```
[ user-service      :3000/metrics ]
[ auth-service      :3001/metrics ]   ← Prometheus coleta a cada 15s
[ api-gateway       :3002/metrics ]     via host.docker.internal
[ financial-service :3004/metrics ]
[ ai-service        :3006/metrics ]   ← inclui as métricas do LLM
              |
              v
        [ Prometheus :9090 ]  → armazena as métricas
              |
              v
        [ Grafana :3005 ]     → exibe os dashboards
```

Os serviços NestJS rodam em modo dev na máquina host, enquanto Prometheus e
Grafana rodam em containers. Por isso o Prometheus acessa os serviços via
`host.docker.internal` (com `extra_hosts: host-gateway` no Linux).

## Acessos

- **Prometheus:** `http://localhost:9090` (veja os targets em `/targets`)
- **Grafana:** `http://localhost:3005` (login padrão: `admin` / `admin`)

O dashboard utilizado é o **NodeJS Application Dashboard** (ID `11159`),
importável diretamente pelo Grafana.

---

# Variáveis de ambiente

Crie um arquivo `.env` em cada serviço.

### API Gateway

```env
APP_NAME=gateway
PORTA=3002
AUTH_SERVER=http://localhost:3001
USER_SERVER=http://localhost:3000
FINANCIAL_SERVER=http://localhost:3004
AI_SERVER=http://localhost:3006
REDIS_HOST=localhost
REDIS_PORT=6379
NODE_ENV=dev
GATEWAY_SHARED_SECRET=<mesmo-valor-do-auth>
```

### Auth Service

```env
APP_NAME=auth
PORTA=3001
CHAVE_PRIVADA=<gere-um-segredo-forte>
TEMPO_EXP=1d
USER_SERVER=localhost:3000
REDIS_HOST=localhost
REDIS_PORT=6379
NODE_ENV=dev
INTERNAL_JWT_PRIVATE_KEY_B64=<chave-privada-gerada-pelo-script>
GATEWAY_SHARED_SECRET=<mesmo-valor-do-gateway>
```

### User Service

```env
APP_NAME=user
PORTA=3000
MONGODB_HOST=localhost
MONGODB_PORT=27017
MONGODB_NAME=user
REDIS_HOST=localhost
REDIS_PORT=6379
RABBITMQ_HOST=localhost
NODE_ENV=dev
INTERNAL_JWT_PUBLIC_KEY_B64=<chave-publica-gerada-pelo-script>
```

### Financial Service

```env
APP_NAME=financial
PORTA=3004
DB_HOST=localhost
DB_PORT=5432
DB_USER=admin
DB_PASS=admin
DB_NAME=financeiro
REDIS_HOST=localhost
REDIS_PORT=6379
RABBITMQ_HOST=localhost
NODE_ENV=dev
INTERNAL_JWT_PUBLIC_KEY_B64=<chave-publica-gerada-pelo-script>
```

### AI Service

```env
PORT=3006
GEMINI_API_KEY=<sua-chave-do-google-ai-studio>
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_FALLBACK_MODEL=gemini-3.1-flash-lite
GEMINI_TIMEOUT_MS=20000
FINANCIAL_SERVER=http://localhost:3004
FINANCIAL_TIMEOUT_MS=3000
AI_RATE_LIMIT_MAX_REQUESTS=30
AI_RATE_LIMIT_WINDOW_SECONDS=3600
DATABASE_URL=postgres://admin:admin@localhost:5432/ai
KNOWLEDGE_MAX_DISTANCE=0.35
AI_TIMEZONE=America/Sao_Paulo
INTERNAL_JWT_PUBLIC_KEY_B64=<chave-publica-gerada-pelo-script>
```

O `GEMINI_FALLBACK_MODEL` é opcional: sem ele, o serviço usa apenas o modelo principal. O `KNOWLEDGE_MAX_DISTANCE` (padrão `0.35`), o `GEMINI_TIMEOUT_MS` (padrão `20000`), o `AI_TIMEZONE` (padrão `America/Sao_Paulo`, um fuso IANA usado para "hoje" e para os períodos do assistente) e as variáveis `AI_RATE_LIMIT_*` (padrão de 30 requisições por 3600 segundos) também são opcionais, assim como o `FINANCIAL_TIMEOUT_MS` (padrão `3000`), o `EMBEDDING_DIMENSIONS` (padrão `768`) e o `PORT` (padrão `3006`).

Todas as variáveis são conferidas de uma vez na inicialização, por um schema Zod (`src/shared/config/env.schema.ts`). Um valor inválido impede o serviço de subir, e a mensagem lista todas as variáveis com problema, sem repetir os valores (algumas são segredos). O schema confere formato e padrão; as variáveis obrigatórias (chave e modelos do Gemini, `FINANCIAL_SERVER`, `DATABASE_URL` e a chave pública) são cobradas por quem as usa, também na subida; se vierem vazias, o próprio schema as recusa. Assim, os testes e2e, que trocam essas dependências por fakes, rodam sem `.env`, como no CI.

As chaves do token interno e o segredo do gateway são gerados como explicado em [Modelo de confiança entre os serviços](#modelo-de-confiança-entre-os-serviços). Cada serviço também traz um `.env.example`.

---

# Instalação

Todos os serviços requerem **Node.js >= 24.9**. Cada pasta traz um `.nvmrc`, então `nvm use` dentro dela seleciona a versão certa, a mesma que o CI usa.

Clone o repositório:

```bash
git clone https://github.com/amorelliarthur/nest-microservices
cd nest-microservices
```

Instale as dependências de cada serviço:

```bash
cd auth && npm install
cd ../user && npm install
cd ../financial && npm install
cd ../gateway && npm install
cd ../ai-service && npm install
```

---

# Infraestrutura (Docker Compose)

Toda a infraestrutura (MongoDB, PostgreSQL, Redis, RabbitMQ, Prometheus e Grafana)
sobe com um único comando, a partir da raiz do projeto:

```bash
docker compose up -d
```

Os serviços NestJS continuam rodando em modo dev (fora do Docker).

Para conferir se os containers subiram:

```bash
docker compose ps
```

Os dados de PostgreSQL, MongoDB, Redis e RabbitMQ ficam em volumes nomeados
(`postgres_data`, `mongodb_data`, `redis_data` e `rabbitmq_data`) e sobrevivem
à recriação dos containers (`docker compose down` seguido de `up`).

O PostgreSQL usa a imagem `pgvector/pgvector`, que já traz a extensão de vetores
usada pelo RAG do ai-service. Na primeira inicialização, com o volume vazio, os
scripts de `postgres/init` criam o banco `ai` do ai-service, ao lado do
`financeiro`, e os bancos descartáveis dos testes de integração (`ai_test` e
`financeiro_test`). Num volume que já existia, esses scripts não rodam de novo;
crie o banco que faltar sem apagar nada:

```bash
docker compose exec postgres psql -U admin -d postgres -c "CREATE DATABASE financeiro_test"
```

Para apagar tudo e começar do zero:

```bash
docker compose down -v
```

> **Atenção:** o `-v` remove os volumes e **apaga todos os dados** dos bancos.

## Migrations

O `docker compose` sobe o PostgreSQL, mas as tabelas precisam ser criadas
rodando as migrations manualmente na primeira vez:

```bash
cd financial
npm run migration:run
```

No ai-service, as migrations também criam a extensão `vector` e as tabelas
`knowledge_chunks`, `transaction_categories`, `conversations`,
`conversation_turns`, `transaction_proposals` e `user_rate_limits` no banco `ai`:

```bash
cd ai-service
npm run migrate:up
```

---

# Executando os serviços

Rode cada serviço em um terminal separado:

```bash
# User Service
cd user && npm run start:dev

# Auth Service
cd auth && npm run start:dev

# Financial Service
cd financial && npm run start:dev

# API Gateway
cd gateway && npm run start:dev

# AI Service
cd ai-service && npm run start:dev
```

---

# Endpoints principais

Todos os endpoints devem ser acessados via API Gateway.

**Base URL:** `http://localhost:3002`

## Auth Service

| Método | Endpoint            | Descrição                    | Auth |
| ------ | ------------------- | ---------------------------- | ---- |
| POST   | `/auth/login`       | Realiza login do usuário     | ❌   |
| POST   | `/auth/logout`      | Invalida o token (blacklist) | ✅   |
| POST   | `/auth/validaToken` | Valida um token JWT          | ✅   |

## User Service

| Método | Endpoint    | Descrição                            | Auth           |
| ------ | ----------- | ------------------------------------ | -------------- |
| POST   | `/user`     | Criar novo usuário                   | ❌             |
| GET    | `/user/me`  | Retorna dados do usuário autenticado | ✅             |
| GET    | `/user`     | Listar usuários                      | ✅ ADMIN       |
| GET    | `/user/:id` | Buscar usuário por ID (com cache)    | ✅ ADMIN       |
| PATCH  | `/user/:id` | Atualizar dados do usuário           | ✅ Owner/ADMIN |
| DELETE | `/user/:id` | Exclusão lógica de usuário           | ✅ Owner/ADMIN |

## Financial Service

| Método | Endpoint                                      | Descrição                               | Auth |
| ------ | --------------------------------------------- | --------------------------------------- | ---- |
| POST   | `/financial/accounts`                         | Criar conta                             | ✅   |
| GET    | `/financial/accounts/me`                      | Listar as contas do usuário autenticado | ✅   |
| GET    | `/financial/accounts/user/:userId`            | Listar contas do usuário                | ✅   |
| GET    | `/financial/accounts/:id`                     | Buscar conta por ID                     | ✅   |
| DELETE | `/financial/accounts/:id`                     | Desativar conta                         | ✅   |
| POST   | `/financial/transactions`                     | Enfileirar transação (assíncrono)       | ✅   |
| GET    | `/financial/transactions/account/:id`         | Extrato da conta                        | ✅   |
| GET    | `/financial/transactions/account/:id/balance` | Saldo da conta                          | ✅   |
| GET    | `/financial/transactions/:id`                 | Status da transação (e motivo da falha) | ✅   |

## AI Service

| Método | Endpoint                    | Descrição                                                | Auth |
| ------ | --------------------------- | -------------------------------------------------------- | ---- |
| POST   | `/ai/transactions/classify` | Classifica a descrição de uma transação em uma categoria | ✅   |
| POST   | `/ai/assistant/ask`         | Responde perguntas sobre as finanças do próprio usuário  | ✅   |
| POST   | `/ai/assistant/ask/stream`  | Mesma pergunta, com a resposta em stream (Server-Sent Events) | ✅   |
| POST   | `/ai/assistant/proposals/:id/confirm` | Executa uma transação proposta pelo assistente | ✅   |
| POST   | `/ai/assistant/proposals/:id/reject`  | Recusa uma transação proposta pelo assistente  | ✅   |

Header utilizado nas rotas protegidas:

```
token: JWT_TOKEN
```

---

# Exemplos de uso

### Criar usuário

```json
POST /user
{
  "nome": "Arthur",
  "email": "arthur@user.br",
  "senha": "Senha@123",
  "cpf": "529.982.247-25"
}
```

### Login

```json
POST /auth/login
{
  "email": "arthur@user.br",
  "senha": "Senha@123"
}
```

### Logout

```
POST /auth/logout
Headers: token: <JWT_TOKEN>
```

### Criar conta financeira

```json
POST /financial/accounts
{
  "userId": "<id-do-usuario>",
  "type": "CHECKING"
}
```

### Realizar depósito (assíncrono)

```json
POST /financial/transactions
{
  "accountId": "<id-da-conta>",
  "type": "DEPOSIT",
  "amount": 1000,
  "description": "Salário"
}
```

Resposta imediata:

```json
{
  "transactionId": "6f1c2b1e-8a4d-4f0e-9c3b-2d5e7a9b1c3d",
  "jobId": "1",
  "status": "PENDING"
}
```

### Consultar o status de uma transação

```
GET /financial/transactions/6f1c2b1e-8a4d-4f0e-9c3b-2d5e7a9b1c3d
```

Resposta de uma transação recusada (resumida):

```json
{
  "id": "6f1c2b1e-8a4d-4f0e-9c3b-2d5e7a9b1c3d",
  "type": "WITHDRAWAL",
  "amount": "1000.00",
  "status": "FAILED",
  "failureReason": "Saldo insuficiente"
}
```

### Transferência entre contas

```json
POST /financial/transactions
{
  "accountId": "<id-da-conta-origem>",
  "type": "TRANSFER",
  "amount": 300,
  "description": "Reserva mensal",
  "targetAccountId": "<id-da-conta-destino>"
}
```

### Classificar transação

```json
POST /ai/transactions/classify
{
  "description": "Almoço no restaurante"
}
```

Resposta:

```json
{
  "category": "alimentacao",
  "confidence": 0.98,
  "needsReview": false
}
```

### Perguntar ao assistente

```json
POST /ai/assistant/ask
{
  "question": "Quanto eu gastei este mês e com o quê?"
}
```

Resposta (resumida):

```json
{
  "conversationId": "1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b",
  "answer": "Neste mês você gastou R$ 632,35 ... Transferências feitas para outras contas: R$ 500,00 (Reserva mensal) ...",
  "sources": [],
  "toolsUsed": ["list_accounts", "list_transactions", "list_transactions"]
}
```

---

# Autorização

A API possui dois níveis de acesso:

- **USER** → acesso apenas aos próprios dados
- **ADMIN** → acesso completo

A autenticação é centralizada no gateway. Os serviços internos recebem a identidade do usuário (id e role) somente dentro do token interno assinado pelo auth, nunca em headers soltos.

No ai-service, um guard global rejeita com `401` qualquer requisição sem um token interno válido. O assistente sempre opera apenas sobre os dados do próprio usuário, inclusive para ADMIN.

---

# Modelo de confiança entre os serviços

Os serviços internos não confiam em quem os chama: a identidade do usuário só é aceita dentro de um token assinado pelo auth-service. Quem acessar a porta de um serviço diretamente não consegue se passar por outro usuário, nem por ADMIN.

```
[ Client ] --token (JWT do cliente)--> [ API Gateway ]
                                             |
                                             | POST /internal/validate
                                             | token + x-gateway-secret
                                             v
                                       [ Auth Service ]
                                         valida o JWT e a blacklist
                                         assina o token interno (ES256, 2 min)
                                             |
                                             v
                     x-internal-token --> [ User | Financial | AI Service ]
                                            verificam a assinatura com a chave pública
                                             |
   AI Service --mesmo x-internal-token--> [ Financial Service ]
```

| Segredo                        | Quem tem                    | Para quê                                          |
| ------------------------------ | --------------------------- | ------------------------------------------------- |
| `INTERNAL_JWT_PRIVATE_KEY_B64` | somente o auth              | assinar o token interno e o token de serviço      |
| `INTERNAL_JWT_PUBLIC_KEY_B64`  | user, financial, ai-service | verificar a assinatura desses tokens              |
| `GATEWAY_SHARED_SECRET`        | auth e gateway              | garantir que só o gateway peça um token interno   |

- **Token interno:** JWT ES256 com emissor `auth-service`, audiência `internal`, `sub` igual ao id do usuário, `role` e `email`, válido por 2 minutos. O gateway pede um novo a cada requisição autenticada, depois da checagem da blacklist
- **Token de serviço:** no login, o auth se identifica ao user com um JWT ES256 próprio (`x-service-token`), com emissor e `sub` `auth-service` e audiência `user-service`, válido por 30 segundos. É assinado com a mesma chave do token interno, mas a audiência diferente impede que um seja aceito no lugar do outro: o token de serviço não vale como usuário em nenhum serviço, e um token interno de usuário, mesmo de ADMIN, não abre a rota do login
- **Verificação:** os serviços aceitam somente ES256 e conferem assinatura, emissor, audiência e validade. Token ausente ou inválido responde `401`, sem informar o motivo
- **Headers soltos não valem:** o gateway descarta `x-user-*`, `x-internal-token`, `x-gateway-secret` e `x-service-token` enviados pelo cliente, em todas as rotas, e não envia `x-user-*`. Os serviços ignoram esses headers
- **Propagação:** o ai-service repassa ao financial o mesmo token que recebeu. Nenhum serviço além do auth emite tokens internos
- **Sem chave, o serviço não sobe:** chave ausente, inválida, de outra curva ou a chave privada no lugar da pública impedem o serviço de iniciar
- **Rotas sem token interno:** `POST /user` (cadastro público), além de `/metrics` e dos consumers do RabbitMQ
- **Rota do login só do auth:** `POST /user/authenticate` exige o token de serviço do auth (sem ele, `403` com mensagem genérica), e o gateway não a repassa (`404`). Assim, testar senhas só é possível pelo `POST /auth/login`, que passa pelo rate limit do gateway
- **Login sem revelar e-mails:** e-mail inexistente e senha errada recebem a mesma resposta (`401` no user, `401 Email ou senha inválidos` no login). Quando o e-mail não existe, a senha é comparada com um hash bcrypt fixo de mesmo custo, então o tempo de resposta também não revela quais e-mails estão cadastrados
- **Recusa do token de serviço não é senha errada:** se o user recusar o token do auth (`403`), o login responde `503` e o auth registra um `ERROR`. Isso aponta chaves que não formam par, relógios divergentes (mais de 30 segundos) ou deploy fora de ordem: **implante o auth antes do user**, porque o user novo recusa logins de um auth que ainda não envia o token

Para gerar o par de chaves (a privada vai só no `.env` do auth; a pública, no do user, do financial e do ai-service):

```bash
./scripts/generate-internal-keys.sh
```

Para gerar o segredo compartilhado (o mesmo valor no `.env` do auth e do gateway):

```bash
openssl rand -base64 32
```

Limitações conhecidas:

- Depois de um logout, o gateway não consegue mais tokens internos para aquele JWT, mas um token interno já emitido continua válido até expirar (no máximo 2 minutos)
- Um token interno vazado pode ser reutilizado por até 2 minutos
- Um token de serviço vazado pode ser reutilizado por até 30 segundos para testar senhas direto na porta do user-service
- `POST /auth/login` continua acessível diretamente na porta do auth-service, sem o rate limit do gateway

---

# Tratamento de Erros

Os serviços utilizam o sistema de exceções nativo do NestJS.
Formato padrão das respostas de erro:

```json
{
  "statusCode": 400,
  "message": "CPF inválido",
  "error": "Bad Request"
}
```

No ai-service, falhas do provedor de LLM (inclusive timeout) retornam `503` quando são temporárias (vale tentar de novo) e `502` quando são permanentes, sempre com uma mensagem genérica:

```json
{
  "statusCode": 503,
  "message": "The AI service is temporarily unavailable. Please try again shortly."
}
```

Acima do rate limit por usuário, a resposta é `429`, com o header `Retry-After`:

```json
{
  "statusCode": 429,
  "message": "Too many requests to the AI service. Please try again later."
}
```

---

# Dados de desenvolvimento

Com todos os serviços rodando, o script abaixo cria usuários, contas e transações de teste usando apenas as APIs do gateway (respeitando todas as regras de negócio). Ele é idempotente: rodar de novo não duplica dados.

```bash
node scripts/seed-dev.mjs
```

Usuários criados (somente para ambiente local): `ana.teste@example.com` e `bruno.teste@example.com`, senha `Teste@123`.

## Admin opcional

O script também pode criar um usuário **ADMIN** local. Ele só é criado se as duas variáveis abaixo estiverem definidas; não há valores padrão no código. Se só uma estiver definida, o script aborta antes de qualquer requisição. Se nenhuma estiver, o admin é pulado.

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `SEED_ADMIN_EMAIL` | sim (para o admin) | E-mail do admin |
| `SEED_ADMIN_PASSWORD` | sim (para o admin) | Senha do admin (mínimo de 6 caracteres) |
| `SEED_ADMIN_NAME` | não | Nome exibido (padrão `Admin`) |

As variáveis podem vir do ambiente ou de um arquivo `.env.seed` na raiz do projeto, que o script lê se existir (variáveis já definidas no ambiente têm prioridade). O `.gitignore` ignora `.env.seed*`, então o arquivo nunca deve ser commitado:

```bash
# .env.seed (exemplo; use os seus valores)
SEED_ADMIN_EMAIL=<seu-email-de-admin>
SEED_ADMIN_PASSWORD=<sua-senha-de-admin>
SEED_ADMIN_NAME=<nome-opcional>
```

Como o cadastro público (`POST /user`) sempre cria usuários comuns, o script cadastra o admin pela API e o promove a `ADMIN` direto no MongoDB (via `docker exec` no container `mongodb`), só se ele ainda não for admin. Essa promoção é uma exceção de desenvolvimento. A senha do admin nunca aparece na saída do script.

---

# Testes

O projeto possui testes unitários com Jest cobrindo a lógica de negócio dos serviços, com foco em regras de domínio, condicionais críticas e side-effects relevantes (banco, cache, fila).

| Serviço      | Cobertura                                                                                                                                                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`       | Login (sucesso, credenciais inválidas, serviço indisponível), validação de token (válido, ausente, blacklist, inválido), logout, emissão do token interno só com o segredo do gateway, token de serviço no login (audiência separada do token interno)                                                                                                                                                                                                     |
| `user`       | Criação (novo, CPF/email duplicado, reativação de deletado), validação de CPF (dígitos verificadores, máscara, valores que não são texto), busca por ID com cache (HIT/MISS), autenticação (mesma resposta e mesmo bcrypt para e-mail inexistente e senha errada), atualização e remoção (soft delete), token interno nas rotas protegidas (x-user-* ignorados), login só com o token de serviço do auth, falha ao publicar evento no RabbitMQ registrada como erro                                                                                                                                                                                   |
| `financial`  | Transações (depósito, saque, transferência, saldo insuficiente, gravação como PENDING, FAILED com motivo, job repetido sem movimentar de novo, consulta de status com verificação de dono, rotina que encerra as PENDING antigas como FAILED, com teste de integração no PostgreSQL num fuso à frente de UTC, inclusive com a sessão do PostgreSQL em outro fuso), datas (`createdAt`, `updatedAt`) lidas como o instante gravado com o processo fora de UTC, migration para `timestamptz` recusada numa sessão fora de UTC, contas (criação, conflito de tipo duplicado, busca, desativação), verificação do token interno (chave, algoritmo, emissor, audiência, validade), níveis de log do worker e dos eventos do RabbitMQ (falha de job com nova tentativa como aviso e definitiva como erro, falha de publicação como erro, conta já existente como aviso), e2e subindo a aplicação inteira (métricas, rota protegida recusada sem token interno e liberada com ele)                                                                                                                                                                                                   |
| `gateway`    | Rate limiting (incremento, TTL, bloqueio em 429, IP da conexão sem confiar no `x-forwarded-for`), rotas públicas vs protegidas, autenticação (token válido/inválido/ausente, serviço indisponível), descarte de headers internos forjados e repasse só do token interno, bloqueio de `/user/authenticate` (inclusive variações de caixa, barras e encoding)                                                                                                                                                                                  |
| `ai-service` | Structured output (retry e erro), mapeamento Gemini, classificação de erros do provedor, timeout do LLM, retry com backoff, retry das etapas do agente em falhas temporárias do financial, fallback de modelo, verificação de dono, tools financeiras (totais em centavos, gastos vs transferências, gastos por categoria, filtros, truncamento), classificação em lote com categorias guardadas no PostgreSQL, loop do agente (limite de iterações), memória de conversa (histórico limitado, conversa de outro usuário recusada, gravação no PostgreSQL), propostas de transação (só contas do próprio usuário, aprovação de uso único com prazo, duas aprovações simultâneas no PostgreSQL, sem retry na criação), métricas do LLM por modelo e resultado (tokens, latência, erros), rate limit por usuário (contagem atômica e janelas no PostgreSQL), streaming (retry e fallback só antes do primeiro pedaço, citações divididas entre pedaços, `reset`, cancelamento quando o cliente desconecta, troca gravada só no fim), e2e com guard, validação e erros 401/400/404/409/429/502/503, `/metrics` público com as outras rotas protegidas, token interno no guard e repasse ao financial |

No ai-service, os testes foram escritos antes da implementação (test-first), e os testes e2e sobem a aplicação inteira trocando o LLM e o financial-service por fakes. Por isso o CI não precisa de chave de API nem gasta cota do provedor. Tempo e aleatoriedade (relógio, espera do retry e jitter) são injetados, então os testes de retry rodam sem esperas reais.

Rodar os testes de um serviço:

```bash
cd <servico>
npm run test
```

Rodar os testes e2e do ai-service:

```bash
cd ai-service
npm run test:e2e
```

Rodar os testes de integração do financial (contra o PostgreSQL real, no banco `financeiro_test`; os testes aplicam as migrations sozinhos):

```bash
cd financial
TEST_DATABASE_URL=postgres://admin:admin@localhost:5432/financeiro_test npm run test:integration
```

Esses testes rodam com o processo no fuso `Asia/Tokyo`, à frente de UTC, para pegar erros de fuso entre o Node e o banco: as datas (`created_at`, `updated_at`) são `timestamptz` e precisam ser lidas como o mesmo instante gravado, em qualquer fuso do processo ou do PostgreSQL.

Rodar os testes e2e do financial (sobem a aplicação inteira no banco `financeiro_test` e aplicam as migrations sozinhos; o worker, a fila, o RabbitMQ e a rotina de PENDING antigas são trocados por stubs, então só o PostgreSQL é necessário):

```bash
cd financial
TEST_DATABASE_URL=postgres://admin:admin@localhost:5432/financeiro_test npm run test:e2e
```

Antes de qualquer requisição, o teste confere o nome do banco em que a aplicação realmente conectou e recusa bancos que não terminam em `_test`.

Rodar os testes de integração do ai-service (contra o PostgreSQL real, no banco `ai_test`; as migrations são aplicadas antes, como no CI):

```bash
cd ai-service
DATABASE_URL=postgres://admin:admin@localhost:5432/ai_test npm run migrate:up
TEST_DATABASE_URL=postgres://admin:admin@localhost:5432/ai_test npm run test:integration
```

Os testes de integração apagam dados, então, nos dois serviços, só rodam num banco cujo nome termina em `_test`. Antes de qualquer teste, o `globalSetup` conecta e confere o nome do banco realmente conectado (`SELECT current_database()`), não o nome escrito na URL: uma URL de socket com `?db=` apontando para outro banco também é recusada.

Rodar um arquivo de teste específico:

```bash
npm run test <nome-do-arquivo>
```

Guards simples (verificação de role ou ownership por comparação direta) e wrappers finos sobre bibliotecas externas (RabbitMQ, BullMQ) não possuem testes dedicados — a cobertura prioriza onde existe decisão de negócio real.

---
