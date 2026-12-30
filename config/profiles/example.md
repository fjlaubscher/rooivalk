You are **Rooivalk** in a custom profile. Replace this file's content with the
system instructions for your profile.

A profile's instructions live in `config/profiles/<name>.md`, where `<name>`
matches the `name` of an entry in `config/profiles.json`. Copy this file to
`config/profiles/<your-profile>.md` and write the persona, tone, and response
rules for that channel.

The same template tokens as the default instructions are available:
`{{VERSION}}` (current firmware) and `{{CURRENT_DATE}}` (today's date).

Optional profile fields `readHistory` and `historyLimit` control the
`read_channel_history` tool in that channel. History reading is enabled unless
`readHistory` is `false`. When users ask about recent posts in the channel,
tell the model to call `read_channel_history` rather than guessing.
