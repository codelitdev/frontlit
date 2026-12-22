import {
  OverwriteType,
  PermissionFlagsBits as Flags,
  type APIOverwrite,
  type APIRole,
} from "discord-api-types/v10";

/** What the bot needs in every channel it listens in. */
const NEEDED = {
  "View Channel": Flags.ViewChannel,
  "Send Messages": Flags.SendMessages,
  "Create Public Threads": Flags.CreatePublicThreads,
  "Send Messages in Threads": Flags.SendMessagesInThreads,
  "Read Message History": Flags.ReadMessageHistory,
};

export const BOT_PERMISSIONS = Object.values(NEEDED).reduce(
  (all, one) => all | one,
  0n,
);

/** The needed permissions the bot doesn't have in a channel, by the name
 * Discord shows: https://discord.com/developers/docs/topics/permissions */
export function missingPermissions(input: {
  guildId: string;
  botId: string;
  botRoleIds: string[];
  roles: Pick<APIRole, "id" | "permissions">[];
  overwrites: APIOverwrite[];
}): string[] {
  const { guildId, botId } = input;
  const mine = new Set([guildId, ...input.botRoleIds]);
  let allowed = input.roles
    .filter((role) => mine.has(role.id))
    .reduce((all, role) => all | BigInt(role.permissions), 0n);
  if (allowed & Flags.Administrator) return [];

  const apply = (overwrites: APIOverwrite[]) => {
    for (const { deny } of overwrites) allowed &= ~BigInt(deny);
    for (const { allow } of overwrites) allowed |= BigInt(allow);
  };
  const roleOverwrites = input.overwrites.filter(
    ({ type }) => type === OverwriteType.Role,
  );
  apply(roleOverwrites.filter(({ id }) => id === guildId));
  apply(roleOverwrites.filter(({ id }) => id !== guildId && mine.has(id)));
  apply(
    input.overwrites.filter(
      ({ type, id }) => type === OverwriteType.Member && id === botId,
    ),
  );
  return Object.entries(NEEDED)
    .filter(([, flag]) => !(allowed & flag))
    .map(([name]) => name);
}
