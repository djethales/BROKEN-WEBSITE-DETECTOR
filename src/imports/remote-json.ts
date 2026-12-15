import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { ImportError, MAX_IMPORT_BYTES } from './import-error';

const TIMEOUT_MS = 15_000;

const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedV4.addSubnet(network, prefix, 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const blockedV6 = new BlockList();
blockedV6.addSubnet('2001::', 23, 'ipv6');
blockedV6.addSubnet('2001:db8::', 32, 'ipv6');
blockedV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    return !blockedV4.check(address, 'ipv4');
  }
  return version === 6 && globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
}

export interface RemoteJsonRequest {
  url: string;
  headerName?: string;
  headerValue?: string;
  /** Autorise localhost et les réseaux privés : développement uniquement. */
  allowPrivateHosts: boolean;
}

const privateHostError = () =>
  new ImportError('Adresse non autorisée : seules les API publiques sont acceptées.');

/** La connexion utilise l'adresse vérifiée ici : il n'y a pas de seconde résolution DNS. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, found) => {
    const addresses = found as unknown as LookupAddress[];
    if (error) {
      callback(error, '', 0);
    } else if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      callback(privateHostError(), '', 0);
    } else if (options.all) {
      (callback as unknown as (error: null, result: LookupAddress[]) => void)(null, addresses);
    } else {
      callback(null, addresses[0].address, addresses[0].family);
    }
  });
};

async function readBody(response: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_IMPORT_BYTES) {
      throw new ImportError('La réponse de l’API dépasse 5 Mo.');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function open(input: RemoteJsonRequest, url: URL): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        method: 'GET',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: 'application/json',
          'accept-encoding': 'identity',
          'user-agent': 'BrokenWebsiteDetector/1.0',
          ...(input.headerName && input.headerValue
            ? { [input.headerName]: input.headerValue }
            : {}),
        },
        ...(input.allowPrivateHosts ? {} : { lookup: publicLookup }),
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

/** Appelle l'API externe indiquée par un utilisateur et lit sa réponse JSON. */
export async function fetchRemoteJson(input: RemoteJsonRequest): Promise<unknown> {
  const url = new URL(input.url);
  if (url.username || url.password) {
    throw new ImportError('N’indiquez pas d’identifiants dans l’adresse de l’API.');
  }
  // Une IP écrite directement dans l'adresse ne passe pas par la résolution DNS.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!input.allowPrivateHosts && isIP(host) && !isPublicAddress(host)) {
    throw privateHostError();
  }

  let response: IncomingMessage | undefined;
  let body: string;
  try {
    response = await open(input, url);
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400) {
      throw new ImportError('L’API redirige vers une autre adresse. Indiquez l’adresse finale.');
    }
    if (status === 401 || status === 403) {
      throw new ImportError(`L’API a refusé l’accès (HTTP ${status}). Vérifiez l’authentification.`);
    }
    if (status < 200 || status >= 300) {
      throw new ImportError(`L’API a répondu avec une erreur (HTTP ${status}).`);
    }
    body = await readBody(response);
  } catch (error) {
    if (error instanceof ImportError) {
      throw error;
    }
    const { name, code } = error as NodeJS.ErrnoException;
    throw new ImportError(
      name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR'
        ? 'L’API n’a pas répondu à temps.'
        : 'Connexion à l’API impossible. Vérifiez l’adresse.',
    );
  } finally {
    response?.destroy();
  }
  try {
    return JSON.parse(body.replace(/^﻿/, '')) as unknown;
  } catch {
    throw new ImportError('La réponse de l’API n’est pas au format JSON.');
  }
}
