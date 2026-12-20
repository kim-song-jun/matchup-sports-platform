import { BadRequestException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { V1AuthGuard } from '../auth/v1-auth.guard';
import { PrismaService } from '../prisma/prisma.service';
import { ChatController } from './chat.controller';
import { ChatService } from './chat.service';

const user = {
  id: 'user-1',
  email: 'host@teameet.v1',
  accountStatus: 'active' as const,
  onboardingStatus: 'completed' as const,
};

describe('ChatController', () => {
  const chatService = {
    rooms: jest.fn(),
    resolve: jest.fn(),
    detail: jest.fn(),
    messages: jest.fn(),
    sendMessage: jest.fn(),
    updateMe: jest.fn(),
    leave: jest.fn(),
  };

  let controller: ChatController;

  beforeEach(async () => {
    jest.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [ChatController],
      providers: [
        { provide: ChatService, useValue: chatService },
        { provide: PrismaService, useValue: {} },
        { provide: V1AuthGuard, useValue: { canActivate: jest.fn(() => true) } },
      ],
    }).compile();
    controller = moduleRef.get(ChatController);
  });

  it('returns rooms', async () => {
    chatService.rooms.mockResolvedValue({ items: [{ roomId: 'room-1' }] });
    await expect(controller.rooms(user, { roomType: 'match' })).resolves.toEqual({
      items: [{ roomId: 'room-1' }],
    });
  });

  it('resolves a room', async () => {
    chatService.resolve.mockResolvedValue({ roomId: 'room-1', created: false });
    await expect(controller.resolve(user, { targetType: 'match', targetId: 'match-1' })).resolves.toEqual({
      roomId: 'room-1',
      created: false,
    });
  });

  it('returns room detail', async () => {
    chatService.detail.mockResolvedValue({ roomId: 'room-1', title: '채팅' });
    await expect(controller.detail(user, 'room-1')).resolves.toEqual({ roomId: 'room-1', title: '채팅' });
  });

  it('returns messages', async () => {
    chatService.messages.mockResolvedValue({ items: [{ messageId: 'message-1' }] });
    await expect(controller.messages(user, 'room-1', { limit: 30 })).resolves.toEqual({
      items: [{ messageId: 'message-1' }],
    });
  });

  it('sends message', async () => {
    chatService.sendMessage.mockResolvedValue({ messageId: 'message-1', status: 'sent' });
    await expect(controller.sendMessage(user, 'room-1', { content: '안녕하세요' }, undefined)).resolves.toEqual({
      messageId: 'message-1',
      status: 'sent',
    });
    expect(chatService.sendMessage).toHaveBeenCalledWith(user, 'room-1', { content: '안녕하세요' }, null);
  });

  it('passes a valid X-Client-Message-Id to the service', async () => {
    chatService.sendMessage.mockResolvedValue({ messageId: 'message-1' });
    const id = '3f2b8c1e-9a4d-4e7b-8c55-0d1f2a3b4c5d';

    await controller.sendMessage(user, 'room-1', { content: '안녕하세요' }, id);

    expect(chatService.sendMessage).toHaveBeenCalledWith(user, 'room-1', { content: '안녕하세요' }, id);
  });

  it.each([
    ['empty', ''],
    ['too long', 'a'.repeat(65)],
    ['a space', 'abc def'],
    ['an underscore', 'abc_def'],
    ['a joined duplicate header', 'abc, def'],
  ])('rejects an X-Client-Message-Id with %s before sending anything', (_label, id) => {
    // The header is parsed before the service is called, so the controller throws instead of returning a rejected promise.
    let thrown: unknown;
    try {
      controller.sendMessage(user, 'room-1', { content: '안녕하세요' }, id);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: 'X-Client-Message-Id' },
    });
    expect(chatService.sendMessage).not.toHaveBeenCalled();
  });

  it('accepts an X-Client-Message-Id of exactly 64 characters', async () => {
    chatService.sendMessage.mockResolvedValue({ messageId: 'message-1' });

    await controller.sendMessage(user, 'room-1', { content: '안녕하세요' }, 'a'.repeat(64));

    expect(chatService.sendMessage).toHaveBeenCalledWith(user, 'room-1', { content: '안녕하세요' }, 'a'.repeat(64));
  });

  it('updates my room settings', async () => {
    chatService.updateMe.mockResolvedValue({ roomId: 'room-1', pinned: true });
    await expect(controller.updateMe(user, 'room-1', { pinned: true })).resolves.toEqual({
      roomId: 'room-1',
      pinned: true,
    });
  });

  it('leaves room', async () => {
    chatService.leave.mockResolvedValue({ roomId: 'room-1', status: 'left' });
    await expect(controller.leave(user, 'room-1', { reason: '정리' })).resolves.toEqual({
      roomId: 'room-1',
      status: 'left',
    });
  });
});
