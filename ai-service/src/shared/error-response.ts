// Corpo de erro enviado ao cliente: status e mensagem genérica, sem detalhes internos.
// Usado pelos exception filters e pelos eventos "error" do stream, para as duas saídas não divergirem
export interface ErrorResponse {
  statusCode: number;
  message: string;
}
