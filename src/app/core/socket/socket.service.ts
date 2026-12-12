import { Injectable } from '@angular/core';
import { io, Socket } from 'socket.io-client';
import { API_CONFIG } from '../config/api.config';

@Injectable({
  providedIn: 'root',
})
export class SocketService {
  private socket?: Socket;
  private token?: string;

  connect(value: string | null | undefined = this.token): void {
    const token = value ?? undefined;
    if (this.socket) {
      if (this.token !== token) {
        this.socket.disconnect();
        this.token = token;
        this.socket.auth = token ? { token } : {};
      }
      this.socket.connect();
      return;
    }

    this.token = token;
    this.socket = io(API_CONFIG.SOCKET_URL, {
      transports: ['polling', 'websocket'],
      auth: token ? { token } : {},
    });

    this.socket.on('connect', () => {
      console.log('🟢 Socket conectado:', this.socket?.id);
    });

    this.socket.on('disconnect', () => {
      console.log('🔴 Socket desconectado');
    });

    this.socket.on('connect_error', (err) => {
      console.error('❌ Error de conexión socket:', err.message);
    });
  }
  
    emit(event: string, data: any): void {
    this.socket?.emit(event, data);
  }

  on(event: string, callback: (data: any) => void): void {
    this.socket?.on(event, callback);
  }

  /** Quita un listener puesto con `on` (pasar la misma función). */
  off(event: string, callback: (data: any) => void): void {
    this.socket?.off(event, callback);
  }

  getSocket(): Socket {
    if (!this.socket) throw new Error('Socket no conectado');
    return this.socket;
  }

  authenticate(token: string): void {
    this.connect(token);
  }

  disconnect(): void {
    if (!this.socket) return;
    this.socket.disconnect();
  }
  
}
