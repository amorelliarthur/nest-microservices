import {
  Injectable,
  ConflictException,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as bcrypt from 'bcrypt';
import { User, UserDocument } from './schemas/user.schema';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { RedisService } from '../common/redis/redis.service';
import { RabbitMQService } from '../common/rabbitmq/rabbitmq.service';

const CACHE_TTL = 300; // 5 minutos

// Hash bcrypt (custo 10, o mesmo das senhas) de um valor aleatório descartado.
// Quando o e-mail não existe, a senha é comparada com ele, para o tempo de
// resposta não revelar quais e-mails estão cadastrados.
const DUMMY_PASSWORD_HASH =
  '$2b$10$dfBTW2Jp2QQz1MzNJqPzQOM0rvpESNtnQCa.v.ljUBwf.TgbNm68O';

interface UserFilter {
  deletedAt: null;
  nome?: { $regex: string; $options: string };
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly redisService: RedisService,
    private readonly rabbitMQService: RabbitMQService,
  ) {}

  async create(dto: CreateUserDto): Promise<UserDocument> {
    const existe = await this.userModel.findOne({
      $or: [{ email: dto.email }, { cpf: dto.cpf }],
    });

    // Ativo: bloqueia
    if (existe && !existe.deletedAt) {
      throw new ConflictException('Email ou CPF já cadastrado');
    }

    const senhaHash = await bcrypt.hash(dto.senha, 10);

    let user: UserDocument;

    // Deletado: reativa com os novos dados
    if (existe && existe.deletedAt) {
      existe.set({ ...dto, senha: senhaHash, deletedAt: null });
      user = await existe.save();
    } else {
      // Novo usuário
      user = await new this.userModel({
        ...dto,
        senha: senhaHash,
        deletedAt: null,
      }).save();
    }

    // publica evento — financial-service vai criar a conta
    await this.rabbitMQService.publish('user.created', {
      userId: user._id.toString(),
      nome: user.nome,
      email: user.email,
    });

    return user;
  }

  async findAll(nome?: string): Promise<UserDocument[]> {
    const filtro: UserFilter = { deletedAt: null };

    // Se enviou nome, busca por regex case-insensitive
    if (nome) {
      filtro.nome = { $regex: nome, $options: 'i' };
    }

    return this.userModel.find(filtro);
  }

  async findById(id: string): Promise<UserDocument> {
    const cacheKey = `user:${id}`;

    // tenta buscar do cache primeiro
    const cached = await this.redisService.get(cacheKey);
    if (cached) {
      this.logger.debug(`Cache HIT user:${id}`);
      return JSON.parse(cached) as UserDocument;
    }

    // se não tem cache, busca no MongoDB
    this.logger.debug(`Cache MISS user:${id}`);
    const user = await this.userModel.findOne({ _id: id, deletedAt: null });
    if (!user) throw new NotFoundException('Usuário não encontrado');

    // salva no cache para próximas requisições
    await this.redisService.set(
      cacheKey,
      JSON.stringify(user.toObject()),
      CACHE_TTL,
    );

    return user;
  }

  // Usado internamente pelo auth-service para autenticar
  async authenticate(email: string, senha: string) {
    const user = await this.userModel
      .findOne({ email, deletedAt: null })
      .select('+senha');

    // Mesma resposta e o mesmo bcrypt para e-mail inexistente e senha errada:
    // nem o status nem o tempo revelam se o e-mail está cadastrado
    const senhaValida = await bcrypt.compare(
      senha,
      user?.senha ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !senhaValida) {
      throw new UnauthorizedException('Credenciais inválidas');
    }

    // Não retorna a senha para fora do serviço
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { senha: _senha, ...result } = user.toObject();
    return result;
  }

  async update(id: string, dto: UpdateUserDto): Promise<UserDocument> {
    if (dto.senha) {
      dto.senha = await bcrypt.hash(dto.senha, 10);
    }

    const user = await this.userModel.findOneAndUpdate(
      { _id: id, deletedAt: null },
      dto,
      { returnDocument: 'after' },
    );

    if (!user) throw new NotFoundException('Usuário não encontrado');

    // invalida o cache — dados foram alterados
    await this.redisService.del(`user:${id}`);
    this.logger.debug(`Cache INVALIDATED user:${id}`);
    return user;
  }

  // Soft delete
  async remove(id: string): Promise<void> {
    const user = await this.userModel.findOneAndUpdate(
      { _id: id, deletedAt: null },
      { deletedAt: new Date() },
      { returnDocument: 'after' },
    );

    if (!user) throw new NotFoundException('Usuário não encontrado');

    // invalida o cache — usuário foi deletado
    await this.redisService.del(`user:${id}`);
    this.logger.debug(`Cache INVALIDATED user:${id}`);
  }
}
