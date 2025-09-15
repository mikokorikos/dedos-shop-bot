// index.js — Bot de bienvenida robusto con cola, GIF y botones
// Requisitos: Node 18+, discord.js v14, dotenv

const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActivityType,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require("discord.js");
const fs = require("node:fs");
require("dotenv").config();

// ======== Configuración ========
const CONFIG = {
  RATE_MS: parseInt(process.env.WELCOME_RATE_MS || "1500", 10), // ms entre envíos
  CONCURRENCY: parseInt(process.env.WELCOME_CONCURRENCY || "1", 10), // tareas por tick
  MAX_QUEUE: parseInt(process.env.WELCOME_MAX_QUEUE || "5000", 10), // tope cola
  SHOW_DEBUG: /^1|true$/i.test(process.env.DEBUG || "0"),
  GUILD_URL: process.env.GUILD_URL || "https://discord.gg/dedos",
  HELP_URL: process.env.HELP_URL || process.env.GUILD_URL || "https://discord.gg/dedos",
  VERIFICATION_CHANNEL_ID: process.env.VERIFICATION_CHANNEL_ID || "1414054541871153153",
  INVITE_CHANNEL_ID: process.env.INVITE_CHANNEL_ID || "1417041676135956481",
  BRAND_ICON:
    process.env.BRAND_ICON ||
    "https://cdn.discordapp.com/attachments/1412699909949358151/1417020355389952031/8acfd3c22d8286c858abb3e9b4bc97cc.jpg",
};

if (!process.env.TOKEN) {
  console.error("[FATAL] Falta TOKEN en el entorno (.env)");
  process.exit(1);
}

// ======== Cliente Discord ========
const bot = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers, // Requiere activar "Server Members Intent" en el portal
  ],
  partials: [Partials.Channel], // útil para DMs en algunos flujos
});

// ======== Cola con limitación de tasa/concurrencia ========
class RateLimitedQueue {
  constructor({ intervalMs, concurrency, maxQueue }) {
    this.intervalMs = Math.max(250, Number(intervalMs) | 0);
    this.concurrency = Math.max(1, Number(concurrency) | 0);
    this.maxQueue = Math.max(1, Number(maxQueue) | 0);
    this.queue = [];
    this.active = 0;
    this.timer = null;
    this.lastReport = 0;
  }

  start() {
    if (this.timer) return;
    const t = setInterval(() => this.#tick(), this.intervalMs);
    if (typeof t.unref === "function") t.unref();
    this.timer = t;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  size() {
    return this.queue.length + this.active;
  }

  push(fn) {
    if (this.queue.length >= this.maxQueue) {
      console.warn(
        `[QUEUE] Cola llena (${this.queue.length}/${this.maxQueue}). Se descarta para proteger recursos.`
      );
      return false;
    }
    this.queue.push(fn);
    this.#maybeReport();
    return true;
  }

  async #run(fn) {
    this.active++;
    try {
      await fn();
    } catch (err) {
      console.error("[QUEUE] Tarea falló:", err?.stack || err);
    } finally {
      this.active--;
    }
  }

  #tick() {
    for (let i = 0; i < this.concurrency && this.queue.length > 0; i++) {
      const fn = this.queue.shift();
      this.#run(fn);
    }
  }

  #maybeReport() {
    const now = Date.now();
    if (now - this.lastReport > 10_000) {
      this.lastReport = now;
      console.log(`[QUEUE] Pendientes: ${this.queue.length}, activos: ${this.active}`);
    }
  }
}

const welcomeQueue = new RateLimitedQueue({
  intervalMs: CONFIG.RATE_MS,
  concurrency: CONFIG.CONCURRENCY,
  maxQueue: CONFIG.MAX_QUEUE,
});

// ======== Utilidades ========
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function buildWelcomeEmbed(member) {
  let authorName = CONFIG.GUILD_URL;
  try {
    authorName = new URL(CONFIG.GUILD_URL).host || CONFIG.GUILD_URL;
  } catch {}

  const title = "¡Bienvenido a dedos!";
  const verificationLink = `https://discord.com/channels/${member.guild.id}/${CONFIG.VERIFICATION_CHANNEL_ID}`;
  const inviteLink = `https://discord.com/channels/${member.guild.id}/${CONFIG.INVITE_CHANNEL_ID}`;
  const description = [
    `Hola <@${member.id}>, gracias por unirte 👋`,
    `Ahora somos **${member.guild.memberCount}** miembros 🎉`,
    "\nPrimero verifica para obtener acceso a los canales:",
    `[#verificación](${verificationLink}) • [#invitación](${inviteLink})`,
    "\nAquí siempre tenemos eventos activos.",
    "Más info: consulta el canal de información del servidor.",
    "Soporte: usa el canal de ayuda.",
    "\nEste servidor es de **trades, middleman y ventas**.",
    "\n¡Disfruta tu estancia y no olvides invitar a tus amigos! 🙌",
  ].join("\n");

  return new EmbedBuilder()
    .setColor(0x5000ab)
    .setTitle(title)
    .setAuthor({ name: authorName, iconURL: CONFIG.BRAND_ICON })
    .setDescription(description)
    .setFooter({ text: `Gracias por unirte a ${CONFIG.GUILD_URL}`, iconURL: CONFIG.BRAND_ICON });
}

// ======== Listeners ========
bot.once("ready", () => {
  console.log(`✅ Bot conectado como ${bot.user.tag}`);
  bot.user.setPresence({
    activities: [{ name: "nuevos miembros", type: ActivityType.Watching }],
    status: "online",
  });
  welcomeQueue.start();
});

bot.on("guildMemberAdd", (member) => {
  const queued = welcomeQueue.push(async () => {
    const embed = buildWelcomeEmbed(member);

    // Botones con enlaces
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Servidor").setURL(CONFIG.GUILD_URL),
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel("Verificación")
        .setURL(`https://discord.com/channels/${member.guild.id}/${CONFIG.VERIFICATION_CHANNEL_ID}`),
      new ButtonBuilder()
        .setStyle(ButtonStyle.Link)
        .setLabel("Invitación")
        .setURL(`https://discord.com/channels/${member.guild.id}/${CONFIG.INVITE_CHANNEL_ID}`),
      new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Ayuda").setURL(CONFIG.HELP_URL)
    );

    // GIF: detectar nombre correcto o usar var de entorno
    const gifPath = (function resolveGif() {
      if (process.env.WELCOME_GIF && fs.existsSync(process.env.WELCOME_GIF)) return process.env.WELCOME_GIF;
      if (fs.existsSync("dedosgif.gif")) return "dedosgif.gif";
      if (fs.existsSync("dedosgift.gif")) return "dedosgift.gif"; // fallback por posible tipo de nombre
      return null;
    })();

    // Mostrar el GIF dentro del embed, al fondo
    if (gifPath) {
      embed.setImage("attachment://dedosgif.gif");
    }

    const payload = { content: CONFIG.GUILD_URL, embeds: [embed], components: [row] };
    if (gifPath) payload.files = [{ attachment: gifPath, name: "dedosgif.gif" }];

    try {
      await member.send(payload);
      if (CONFIG.SHOW_DEBUG) console.log(`✉️  DM enviado a ${member.user.tag}`);
    } catch (err) {
      const code = err?.code || err?.name || "ERR";
      console.warn(`⚠️  No se pudo enviar DM a ${member.user.tag} [${code}]`);
    }
  });

  if (!queued) {
    // Si la cola está saturada, evitamos presión adicional.
    console.warn(`⛔ Cola saturada. DM omitido para ${member.user.tag}`);
  }
});

// Errores del cliente/shards
bot.on("error", (e) => console.error("[CLIENT] Error:", e));
bot.on("warn", (m) => CONFIG.SHOW_DEBUG && console.warn("[CLIENT] Warn:", m));
bot.on("shardError", (e, id) => console.error(`[SHARD ${id}] Error:`, e));

// ======== Manejo global de errores (fail-fast + reinicio por supervisor) ========
let shuttingDown = false;
async function shutdown(code = 1) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    welcomeQueue.stop();
    await bot.destroy();
  } catch {}
  finally {
    // Salimos para que el supervisor (PM2/NSSM) reinicie
    process.exit(code);
  }
}

process.on("unhandledRejection", (reason) => {
  console.error("[FATAL] Promesa no manejada:", reason);
  shutdown(1);
});
process.on("uncaughtException", (err) => {
  console.error("[FATAL] Excepción no capturada:", err);
  shutdown(1);
});
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

// ======== Login con reintentos exponenciales ========
async function loginWithRetry(token) {
  const maxAttempts = Math.max(1, parseInt(process.env.LOGIN_MAX_ATTEMPTS || "6", 10));
  let delay = Math.max(1000, parseInt(process.env.LOGIN_RETRY_MS || "5000", 10));

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await bot.login(token);
      return; // listo
    } catch (err) {
      const msg = String(err?.message || err);
      // Token inválido: terminar sin reintentos
      if (/invalid.*token/i.test(msg) || /401/.test(msg)) {
        console.error("[FATAL] TOKEN inválido. Saliendo.");
        return shutdown(1);
      }
      console.warn(`Login falló (intento ${attempt}/${maxAttempts}): ${msg}`);
      if (attempt === maxAttempts) {
        console.error("[FATAL] No se pudo iniciar sesión tras múltiples intentos.");
        return shutdown(1);
      }
      await sleep(delay);
      delay = Math.min(delay * 2, 60_000); // tope 60s
    }
  }
}

loginWithRetry(process.env.TOKEN);

