import type {
  ActivitySettings,
  Attachment,
  AppLocale,
  AuthResponse,
  BotApplication,
  BotCommandWithBot,
  ChangeEmailInput,
  ChangePasswordInput,
  ChannelCategory,
  CreateEventInput,
  DetectedActivity,
  ForgotPasswordRequest,
  ForumPost,
  ForumTag,
  GameDetectable,
  Invite,
  InboxPage,
  InboxSessionResult,
  InboxTarget,
  InboxView,
  LoginRequest,
  Message,
  Poll,
  ReactionActivity,
  ReactionActivityVersion,
  ReadBoundary,
  RefreshTokenRequest,
  RegisterRequest,
  RegisteredGame,
  ResetPasswordRequest,
  ServerEvent,
  ServerProfile,
  StatusDurationPreset,
  UpdateEventInput,
  UpdateProfileInput,
  UpdatePushPrefsInput,
  User,
  UserStatus,
  Webhook
} from '@chat/shared'

import { readPersistedAuth, writePersistedAuth } from './auth-storage'
import { ApiError, looksLikeMarkup, readApiError, unexpectedHtmlSuccess, type ErrorResponseLike } from './errors'
import { areLocalErrorsActive } from './localErrors'
import type {
  ActiveSession,
  AuditLogEntry,
  AutoModRule,
  CustomEmoji,
  DmConversation,
  EmojiStat,
  GifSearchResult,
  OnboardingConfig,
  SearchResult,
  ServerInsights,
  InAppNotificationDto,
  TranslationCapabilities,
  TranslationResult
} from './types'

export class ApiClient {
  baseUrl = ''
  onAuthFailure: (() => void) | null = null
  onTokenRefresh: ((accessToken: string, refreshToken: string) => void) | null = null
  onApiError: ((error: ApiError) => void) | null = null
  private refreshPromise: { token: string; promise: Promise<AuthResponse> } | null = null

  private async tryRefreshToken(): Promise<AuthResponse | null> {
    const { refreshToken } = readPersistedAuth()
    if (!refreshToken) return null

    try {
      const data = await this.refreshToken(refreshToken)
      if (readPersistedAuth().refreshToken === refreshToken) {
        writePersistedAuth(data.accessToken, data.refreshToken)
        this.onTokenRefresh?.(data.accessToken, data.refreshToken)
      }
      return data
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status === 401 || status === 403) return null
      throw error
    }
  }

  protected async request<T>(
    method: string,
    path: string,
    body?: unknown,
    skipRefresh = false,
    externalSignal?: AbortSignal,
    reportErrors = true
  ): Promise<T> {
    const controller = new AbortController()
    const cancel = () => controller.abort(externalSignal?.reason)
    if (externalSignal?.aborted) cancel()
    else externalSignal?.addEventListener('abort', cancel, { once: true })
    const timeout = setTimeout(() => {
      controller.abort(new DOMException('Request timed out', 'TimeoutError'))
    }, 30_000)
    try {
      return await this.requestWithSignal<T>(method, path, body, skipRefresh, controller.signal, reportErrors)
    } finally {
      clearTimeout(timeout)
      externalSignal?.removeEventListener('abort', cancel)
    }
  }

  private async requestWithSignal<T>(
    method: string,
    path: string,
    body: unknown,
    skipRefresh: boolean,
    signal: AbortSignal,
    reportErrors: boolean
  ): Promise<T> {
    signal.throwIfAborted()
    const headers: Record<string, string> = {
      'Content-Type': 'application/json'
    }

    const { accessToken } = readPersistedAuth()
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`
    }

    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal
    })

    if (
      res.status === 401 &&
      !skipRefresh &&
      !path.includes('/auth/login') &&
      !path.includes('/auth/register') &&
      !path.includes('/auth/refresh')
    ) {
      const currentToken = readPersistedAuth().accessToken
      if (currentToken && currentToken !== accessToken) {
        return this.requestWithSignal<T>(method, path, body, true, signal, reportErrors)
      }
      const refreshed = await this.tryRefreshToken()
      if (refreshed) {
        return this.requestWithSignal<T>(method, path, body, true, signal, reportErrors)
      }
      if (!refreshed) {
        this.onAuthFailure?.()
      }
    }

    const contentType = res.headers.get('content-type') ?? ''
    const isJson = contentType.includes('application/json')

    if (!res.ok) {
      const apiError = await readApiError(res)
      if (reportErrors && res.status !== 401 && !areLocalErrorsActive()) this.onApiError?.(apiError)
      throw apiError
    }

    if (res.status === 204 || res.headers.get('content-length') === '0') {
      return undefined as T
    }

    if (isJson) {
      return (await res.json()) as T
    }

    const htmlSuccess = unexpectedHtmlSuccess(res)
    if (htmlSuccess) {
      if (reportErrors && !areLocalErrorsActive()) this.onApiError?.(htmlSuccess)
      throw htmlSuccess
    }

    try {
      const text = await res.text()
      if (looksLikeMarkup(text)) {
        const markupSuccess = new ApiError('Service unavailable', 503, undefined)
        if (reportErrors && !areLocalErrorsActive()) this.onApiError?.(markupSuccess)
        throw markupSuccess
      }
    } catch (err) {
      if (err instanceof ApiError) throw err
    }

    return undefined as T
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body)
  }

  get<T>(path: string, options?: { signal?: AbortSignal }): Promise<T> {
    return this.request<T>('GET', path, undefined, false, options?.signal)
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body)
  }

  put<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('PUT', path, body)
  }

  delete<T>(path: string): Promise<T> {
    return this.request<T>('DELETE', path)
  }

  login(email: string, password: string): Promise<AuthResponse> {
    const payload: LoginRequest = { email, password }
    // Auth pages show the failure inline; a global toast would duplicate it.
    return this.request<AuthResponse>('POST', '/api/auth/login', payload, true, undefined, false)
  }

  register(username: string, email: string, password: string, inviteCode?: string): Promise<AuthResponse> {
    const payload: RegisterRequest & { inviteCode?: string } = {
      username,
      email,
      password,
      ...(inviteCode ? { inviteCode } : {})
    }
    return this.request<AuthResponse>('POST', '/api/auth/register', payload, true, undefined, false)
  }

  getRegistrationMode(): Promise<{ mode: string }> {
    return this.get<{ mode: string }>('/api/auth/registration-mode')
  }

  async refreshToken(token: string): Promise<AuthResponse> {
    if (this.refreshPromise?.token === token) return this.refreshPromise.promise
    const payload: RefreshTokenRequest = { refreshToken: token }
    const promise = this.post<AuthResponse>('/api/auth/refresh', payload)
    this.refreshPromise = { token, promise }
    try {
      return await promise
    } finally {
      if (this.refreshPromise?.promise === promise) this.refreshPromise = null
    }
  }

  forgotPassword(email: string): Promise<{ message: string }> {
    const payload: ForgotPasswordRequest = { email }
    return this.request<{ message: string }>('POST', '/api/auth/forgot-password', payload, true, undefined, false)
  }

  resetPassword(token: string, password: string): Promise<{ message: string }> {
    const payload: ResetPasswordRequest = { token, password }
    return this.request<{ message: string }>('POST', '/api/auth/reset-password', payload, true, undefined, false)
  }

  getProfile(): Promise<User> {
    return this.get<User>('/api/auth/me')
  }

  searchUsers(
    q: string
  ): Promise<{ id: string; username: string; displayName: string | null; avatarUrl: string | null }[]> {
    return this.get(`/api/auth/users/search?q=${encodeURIComponent(q)}`)
  }

  getMutualServers(userId: string): Promise<{
    servers: {
      id: string
      name: string
      iconUrl: string | null
      channels: { id: string; name: string }[]
    }[]
  }> {
    return this.get(`/api/users/${userId}/mutual-servers`)
  }

  getMutualFriends(userId: string): Promise<{
    friends: {
      id: string
      username: string
      displayName: string | null
      avatarUrl: string | null
      status: string
    }[]
  }> {
    return this.get(`/api/users/${userId}/mutual-friends`)
  }

  getFriends(): Promise<import('@chat/shared').Friend[]> {
    return this.get('/api/friends')
  }

  getPendingFriendRequests(): Promise<import('@chat/shared').FriendRequest[]> {
    return this.get('/api/friends/pending')
  }

  getFriendshipStatus(userId: string): Promise<import('@chat/shared').FriendshipStatusResponse> {
    return this.get(`/api/friends/status/${userId}`)
  }

  sendFriendRequest(userId: string): Promise<{ ok: boolean; friendshipId: string }> {
    return this.post('/api/friends/request', { userId })
  }

  acceptFriendRequest(id: string): Promise<{ ok: boolean }> {
    return this.post(`/api/friends/${id}/accept`, {})
  }

  declineFriendRequest(id: string): Promise<{ ok: boolean }> {
    return this.delete(`/api/friends/${id}/decline`)
  }

  cancelFriendRequest(id: string): Promise<{ ok: boolean }> {
    return this.delete(`/api/friends/${id}/cancel`)
  }

  removeFriend(id: string): Promise<{ ok: boolean }> {
    return this.delete(`/api/friends/${id}`)
  }

  updateDmPrivacy(dmPrivacy: 'everyone' | 'friends_only'): Promise<import('@chat/shared').User> {
    return this.patch('/api/auth/privacy', { dmPrivacy })
  }

  canDmUser(userId: string): Promise<{ allowed: boolean }> {
    return this.get(`/api/dm/can-dm/${userId}`)
  }

  // ── Activity (game / music presence) ──

  getActivitySettings(): Promise<ActivitySettings> {
    return this.get('/api/activity/settings')
  }

  updateActivitySettings(data: Partial<ActivitySettings>): Promise<ActivitySettings> {
    return this.patch('/api/activity/settings', data)
  }

  getRegisteredGames(): Promise<RegisteredGame[]> {
    return this.get('/api/activity/games')
  }

  upsertRegisteredGame(data: {
    name: string
    source?: DetectedActivity['source']
    executable?: string | null
    steamAppId?: string | null
    iconUrl?: string | null
    verified?: boolean
  }): Promise<RegisteredGame> {
    return this.post('/api/activity/games', data)
  }

  updateRegisteredGame(
    id: string,
    data: { name?: string; hidden?: boolean; iconUrl?: string | null }
  ): Promise<RegisteredGame> {
    return this.patch(`/api/activity/games/${id}`, data)
  }

  deleteRegisteredGame(id: string): Promise<{ ok: boolean }> {
    return this.delete(`/api/activity/games/${id}`)
  }

  getActivityServerPrefs(): Promise<{ hiddenServerIds: string[] }> {
    return this.get('/api/activity/servers')
  }

  setActivityServerHidden(serverId: string, hidden: boolean): Promise<{ hidden: boolean }> {
    return this.put(`/api/activity/servers/${serverId}`, { hidden })
  }

  getActivityDetectables(): Promise<GameDetectable[]> {
    return this.get('/api/activity/detectables')
  }

  resolveSteamApp(appId: string): Promise<{ name: string; iconUrl: string; headerUrl: string } | null> {
    return this.get(`/api/activity/steam/${appId}`)
  }

  uploadActivityIcon(dataUrl: string, key: string): Promise<{ url: string }> {
    return this.post('/api/activity/icon', { dataUrl, key })
  }

  getGifEnabled(): Promise<{ enabled: boolean }> {
    return this.get('/api/gif/enabled')
  }

  searchGifs(q: string, limit = 20, offset?: string): Promise<GifSearchResult> {
    const params = new URLSearchParams({ q, limit: String(limit) })
    if (offset) params.set('offset', offset)
    return this.get(`/api/gif/search?${params}`)
  }

  getTrendingGifs(limit = 20, offset?: string): Promise<GifSearchResult> {
    const params = new URLSearchParams({ limit: String(limit) })
    if (offset) params.set('offset', offset)
    return this.get(`/api/gif/trending?${params}`)
  }

  getVoiceToken(channelId: string): Promise<{ token: string; url: string; isAdmin: boolean }> {
    return this.post(`/api/voice/token/${channelId}`)
  }

  getDmVoiceToken(callId: string): Promise<{ token: string; url: string }> {
    return this.post(`/api/voice/dm-token/${callId}`)
  }

  getTranslationCapabilities(): Promise<TranslationCapabilities> {
    return this.get('/api/translation/capabilities')
  }

  getTranslationPreference(): Promise<{ targetLang: string | null }> {
    return this.get('/api/translation/preference')
  }

  setTranslationPreference(targetLang: string | null): Promise<{ targetLang: string | null }> {
    return this.post('/api/translation/preference', { targetLang: targetLang ?? '' })
  }

  /**
   * Translate a message on demand. The server re-fetches the message, checks
   * access, and sends only its natural-language segments to the MT engine —
   * code, URLs and mentions come back preserved. Never persisted.
   */
  translateMessage(messageId: string, targetLang?: string): Promise<TranslationResult> {
    return this.post('/api/translation/translate', {
      messageId,
      ...(targetLang ? { targetLang } : {})
    })
  }

  getVoiceVolumes(): Promise<Record<string, number>> {
    return this.get('/api/voice/volumes')
  }

  setVoiceVolume(targetUserId: string, volume: number): Promise<{ targetUserId: string; volume: number }> {
    return this.put(`/api/voice/volumes/${targetUserId}`, { volume })
  }

  resetVoiceVolume(targetUserId: string): Promise<{ targetUserId: string; volume: number }> {
    return this.delete(`/api/voice/volumes/${targetUserId}`)
  }

  logout(refreshTokenValue: string): Promise<{ message: string }> {
    const payload: RefreshTokenRequest = { refreshToken: refreshTokenValue }
    return this.post<{ message: string }>('/api/auth/logout', payload)
  }

  updateProfile(data: UpdateProfileInput): Promise<User> {
    return this.patch<User>('/api/auth/profile', data)
  }

  updateLocale(locale: AppLocale): Promise<User> {
    return this.patch<User>('/api/auth/locale', { locale })
  }

  async uploadAvatar(file: File): Promise<User> {
    return this.fetchWithFormData<User>('/api/auth/avatar', 'avatar', file)
  }

  deleteAvatar(): Promise<User> {
    return this.delete<User>('/api/auth/avatar')
  }

  changePassword(data: ChangePasswordInput): Promise<{ message: string }> {
    return this.patch<{ message: string }>('/api/auth/password', data)
  }

  changeEmail(data: ChangeEmailInput): Promise<User> {
    return this.patch<User>('/api/auth/email', data)
  }

  updateStatus(status: UserStatus, duration?: StatusDurationPreset): Promise<User> {
    const body: { status: UserStatus; duration?: StatusDurationPreset } = { status }
    if (duration !== undefined) body.duration = duration
    return this.patch<User>('/api/auth/status', body)
  }

  updateCustomStatus(customStatus: string | null): Promise<User> {
    return this.patch<User>('/api/auth/custom-status', { customStatus })
  }

  updatePushPrefs(data: UpdatePushPrefsInput): Promise<User> {
    return this.patch<User>('/api/auth/push-preferences', data)
  }

  getUploadConfig(): Promise<{ maxSizeMb: number }> {
    return this.get('/api/uploads/config')
  }

  private _maxSizeMb: number | null = null
  async getMaxUploadSizeMb(): Promise<number> {
    if (this._maxSizeMb !== null) return this._maxSizeMb
    const cfg = await this.getUploadConfig()
    const raw: unknown = cfg.maxSizeMb
    const max = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
    if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0)
      throw new Error('Invalid upload size configuration')
    this._maxSizeMb = max
    return this._maxSizeMb
  }

  async uploadAttachment(
    file: File,
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal
  ): Promise<Attachment> {
    return this.fetchWithFormData<Attachment>('/api/uploads/attachments', 'file', file, onProgress, signal)
  }

  private async fetchWithFormData<T>(
    path: string,
    fieldName: string,
    file: File,
    onProgress?: (loaded: number, total: number) => void,
    signal?: AbortSignal
  ): Promise<T> {
    const formData = new FormData()
    // Safari can send an empty multipart body for Files restored from IndexedDB
    // (our outbox) or supplied by a picker in a PWA. A plain Blob avoids its
    // disk-backed File serialization path without copying the file into memory.
    // https://bugs.webkit.org/show_bug.cgi?id=319985
    formData.append(fieldName, file.slice(0, file.size, file.type), file.name)

    const headers: Record<string, string> = {}
    const { accessToken } = readPersistedAuth()
    if (accessToken) {
      headers.Authorization = `Bearer ${accessToken}`
    }

    const send = (): Promise<ErrorResponseLike & { ok: boolean }> => {
      if (!onProgress) return fetch(`${this.baseUrl}${path}`, { method: 'POST', headers, body: formData, signal })
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(new DOMException('Upload aborted', 'AbortError'))
          return
        }
        const xhr = new XMLHttpRequest()
        const abort = () => xhr.abort()
        const cleanup = () => signal?.removeEventListener('abort', abort)
        xhr.open('POST', `${this.baseUrl}${path}`)
        xhr.responseType = 'json'
        for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
        xhr.upload.onprogress = (event) =>
          onProgress(
            Math.min(
              file.size,
              event.lengthComputable && event.total > 0
                ? Math.round((event.loaded / event.total) * file.size)
                : event.loaded
            ),
            file.size
          )
        xhr.onload = () => {
          cleanup()
          const bodyText =
            typeof xhr.response === 'string'
              ? xhr.response
              : xhr.response == null
                ? ''
                : JSON.stringify(xhr.response)
          resolve({
            ok: xhr.status >= 200 && xhr.status < 300,
            status: xhr.status,
            statusText: xhr.statusText,
            headers: {
              get: (name: string) => {
                const header = xhr.getResponseHeader(name)
                if (header) return header
                if (name.toLowerCase() === 'content-type' && xhr.response && typeof xhr.response === 'object') {
                  return 'application/json'
                }
                return null
              }
            },
            json: async () => {
              if (xhr.response && typeof xhr.response === 'object') return xhr.response
              if (!bodyText) return {}
              return JSON.parse(bodyText) as unknown
            },
            text: async () => bodyText
          })
        }
        xhr.onerror = () => {
          cleanup()
          reject(new TypeError('Upload connection failed'))
        }
        xhr.onabort = () => {
          cleanup()
          reject(new DOMException('Upload aborted', 'AbortError'))
        }
        signal?.addEventListener('abort', abort, { once: true })
        xhr.send(formData)
      })
    }
    let res = await send()

    if (res.status === 401) {
      const refreshed = await this.tryRefreshToken()
      if (refreshed && !(refreshed as unknown as { _networkError?: boolean })._networkError) {
        headers.Authorization = `Bearer ${refreshed.accessToken}`
        if (signal?.aborted) throw new DOMException('Upload aborted', 'AbortError')
        res = await send()
      } else if (!refreshed) {
        this.onAuthFailure?.()
      }
    }

    if (!res.ok) {
      throw await readApiError(res)
    }

    const htmlSuccess = unexpectedHtmlSuccess(res)
    if (htmlSuccess) throw htmlSuccess

    return (await res.json()) as T
  }

  toggleReaction(
    channelId: string,
    messageId: string,
    emoji: string,
    isCustom = false
  ): Promise<{ action: 'added' | 'removed' }> {
    return this.post(`/api/channels/${channelId}/messages/${messageId}/reactions`, { emoji, isCustom })
  }

  getPinnedMessages(channelId: string): Promise<Message[]> {
    return this.get(`/api/channels/${channelId}/messages/pinned`)
  }

  getPinnedDmMessages(conversationId: string): Promise<Message[]> {
    return this.get(`/api/dm/${conversationId}/messages/pinned`)
  }

  getServerInsights(serverId: string): Promise<ServerInsights> {
    return this.get(`/api/servers/${serverId}/insights`)
  }

  getOnboardingConfig(serverId: string): Promise<OnboardingConfig> {
    return this.get(`/api/servers/${serverId}/onboarding`)
  }

  updateOnboardingConfig(
    serverId: string,
    data: {
      enabled?: boolean
      message?: string | null
      selfAssignableRoleIds?: string[]
    }
  ): Promise<OnboardingConfig> {
    return this.patch(`/api/servers/${serverId}/onboarding`, data)
  }

  getOnboardingWizard(serverId: string): Promise<{
    onboardingEnabled: boolean
    onboardingMessage: string | null
    name: string
    roles: { id: string; name: string; color: string | null }[]
  }> {
    return this.get(`/api/servers/${serverId}/onboarding/wizard`)
  }

  completeOnboarding(serverId: string, roleIds?: string[]) {
    return this.post(`/api/servers/${serverId}/onboarding/complete`, { roleIds })
  }

  changeSelfRoles(serverId: string, roleIds: string[]) {
    return this.patch(`/api/servers/${serverId}/self-roles`, { roleIds })
  }

  async getSelfAssignableRoles(serverId: string): Promise<{ id: string; name: string; color: string | null }[]> {
    const data = await this.get<{ roles: { id: string; name: string; color: string | null }[] }>(
      `/api/servers/${serverId}/onboarding/wizard`
    )
    return data.roles
  }

  getEmojiStats(serverId: string): Promise<EmojiStat[]> {
    return this.get(`/api/servers/${serverId}/emojis/stats`)
  }

  getEmojis(serverId: string): Promise<CustomEmoji[]> {
    return this.get(`/api/servers/${serverId}/emojis`)
  }

  async uploadEmoji(serverId: string, name: string, file: File): Promise<CustomEmoji> {
    const form = new FormData()
    form.append('name', name)
    form.append('image', file.slice(0, file.size, file.type), file.name)
    const headers: Record<string, string> = {}
    const { accessToken } = readPersistedAuth()
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`
    const res = await fetch(`${this.baseUrl}/api/servers/${serverId}/emojis`, {
      method: 'POST',
      headers,
      body: form
    })
    if (!res.ok) {
      throw await readApiError(res)
    }
    const htmlSuccess = unexpectedHtmlSuccess(res)
    if (htmlSuccess) throw htmlSuccess
    return res.json()
  }

  renameEmoji(serverId: string, emojiId: string, name: string): Promise<CustomEmoji> {
    return this.patch(`/api/servers/${serverId}/emojis/${emojiId}`, { name })
  }

  async deleteEmoji(serverId: string, emojiId: string): Promise<void> {
    await this.delete(`/api/servers/${serverId}/emojis/${emojiId}`)
  }

  createPoll(
    channelId: string,
    question: string,
    options: string[],
    multiSelect = false,
    expiresAt?: string
  ): Promise<Message> {
    return this.post(`/api/channels/${channelId}/polls`, { question, options, multiSelect, expiresAt })
  }

  votePoll(pollId: string, optionId: string): Promise<{ poll: Poll }> {
    return this.post(`/api/polls/${pollId}/vote`, { optionId })
  }

  getPoll(pollId: string): Promise<Poll> {
    return this.get(`/api/polls/${pollId}`)
  }

  getThreadMessages(
    channelId: string,
    parentId: string,
    opts?: { cursor?: string; after?: string; around?: string; limit?: number },
    signal?: AbortSignal
  ): Promise<{ messages: Message[]; hasMore: boolean; hasNewer?: boolean }> {
    const params = new URLSearchParams()
    if (opts?.cursor) params.set('cursor', opts.cursor)
    if (opts?.after) params.set('after', opts.after)
    if (opts?.around) params.set('around', opts.around)
    if (opts?.limit != null) params.set('limit', String(opts.limit))
    const qs = params.toString()
    return this.get(`/api/channels/${channelId}/messages/${parentId}/thread${qs ? `?${qs}` : ''}`, signal ? { signal } : undefined)
  }

  getAutoModRules(serverId: string): Promise<AutoModRule[]> {
    return this.get(`/api/servers/${serverId}/automod`)
  }

  updateAutoModRule(
    serverId: string,
    type: string,
    enabled: boolean,
    config: Record<string, unknown>
  ): Promise<AutoModRule> {
    return this.put(`/api/servers/${serverId}/automod/${type}`, { enabled, config })
  }

  getRoles(serverId: string): Promise<import('@chat/shared').Role[]> {
    return this.get(`/api/servers/${serverId}/roles`)
  }

  createRole(
    serverId: string,
    data: { name: string; color?: string; permissions?: string }
  ): Promise<import('@chat/shared').Role> {
    return this.post(`/api/servers/${serverId}/roles`, data)
  }

  updateRole(
    serverId: string,
    roleId: string,
    data: {
      name?: string
      color?: string | null
      permissions?: string
      position?: number
      selfAssignable?: boolean
      isAdmin?: boolean
    }
  ): Promise<import('@chat/shared').Role> {
    return this.patch(`/api/servers/${serverId}/roles/${roleId}`, data)
  }

  deleteRole(serverId: string, roleId: string): Promise<void> {
    return this.delete(`/api/servers/${serverId}/roles/${roleId}`)
  }

  reorderRoles(serverId: string, roleIds: string[]): Promise<void> {
    return this.patch(`/api/servers/${serverId}/roles/reorder`, { roleIds })
  }

  getChannelOverrides(
    channelId: string
  ): Promise<(import('@chat/shared').ChannelPermissionOverride & { roleName: string })[]> {
    return this.get(`/api/channels/${channelId}/overrides`)
  }

  getChannelAccess(
    serverId: string,
    channelId: string,
    options?: { signal?: AbortSignal }
  ): Promise<import('@chat/shared').ChannelAccessContext> {
    return this.get(`/api/servers/${serverId}/channels/${channelId}/access`, options)
  }

  saveChannelAccess(
    serverId: string,
    channelId: string,
    data: import('@chat/shared').ChannelAccessSave
  ): Promise<{ overrides: import('@chat/shared').ChannelAccessRule[] }> {
    return this.put(`/api/servers/${serverId}/channels/${channelId}/access`, data)
  }

  upsertChannelOverride(
    serverId: string,
    channelId: string,
    roleId: string,
    allow: string,
    deny: string
  ): Promise<import('@chat/shared').ChannelPermissionOverride> {
    return this.put(`/api/servers/${serverId}/channels/${channelId}/overrides/${roleId}`, { allow, deny })
  }

  deleteChannelOverride(serverId: string, channelId: string, roleId: string): Promise<void> {
    return this.delete(`/api/servers/${serverId}/channels/${channelId}/overrides/${roleId}`)
  }

  getMyChannelPermissions(serverId: string, channelId: string): Promise<{ permissions: string }> {
    return this.get(`/api/servers/${serverId}/channels/${channelId}/permissions/me`)
  }

  getAllChannelPermissions(serverId: string, options?: { signal?: AbortSignal }): Promise<Record<string, string>> {
    return this.get(`/api/servers/${serverId}/channels/permissions/me`, options)
  }

  assignRoles(serverId: string, userId: string, roleIds: string[]): Promise<unknown> {
    return this.patch(`/api/servers/${serverId}/members/${userId}/roles`, { roleIds })
  }

  createInvite(serverId: string, opts?: { maxUses?: number; expiresInMinutes?: number }): Promise<Invite> {
    return this.post(`/api/servers/${serverId}/invites`, opts)
  }

  getInvites(serverId: string): Promise<Invite[]> {
    return this.get(`/api/servers/${serverId}/invites`)
  }

  deleteInvite(inviteId: string): Promise<void> {
    return this.delete(`/api/invites/${inviteId}`)
  }

  joinViaInvite(code: string): Promise<unknown> {
    return this.post(`/api/invites/${code}/join`)
  }

  resolveVanity(code: string): Promise<{ id: string; name: string; iconUrl: string | null; memberCount: number }> {
    return this.get(`/api/invites/vanity/${code}`)
  }

  joinViaVanity(code: string): Promise<unknown> {
    return this.post(`/api/invites/vanity/${code}/join`)
  }

  toggleBookmark(messageId: string, note?: string): Promise<{ action: 'added' | 'removed'; messageId: string }> {
    return this.post('/api/bookmarks', { messageId, note })
  }

  getBookmarks(cursor?: string): Promise<{ bookmarks: unknown[]; hasMore: boolean }> {
    const params = cursor ? `?cursor=${cursor}` : ''
    return this.get(`/api/bookmarks${params}`)
  }

  getBookmarkIds(): Promise<string[]> {
    return this.get('/api/bookmarks/ids')
  }

  removeBookmark(messageId: string): Promise<void> {
    return this.delete(`/api/bookmarks/${messageId}`)
  }

  searchMessages(
    query: string,
    opts?: {
      serverId?: string
      channelId?: string
      conversationId?: string
      dmOnly?: boolean
      limit?: number
      offset?: number
    },
    options?: { signal?: AbortSignal }
  ): Promise<{ results: SearchResult[]; total: number }> {
    const params = new URLSearchParams({ q: query })
    if (opts?.serverId) params.set('serverId', opts.serverId)
    if (opts?.channelId) params.set('channelId', opts.channelId)
    if (opts?.conversationId) params.set('conversationId', opts.conversationId)
    if (opts?.dmOnly) params.set('dmOnly', 'true')
    if (opts?.limit) params.set('limit', String(opts.limit))
    if (opts?.offset != null) params.set('offset', String(opts.offset))
    return this.get(`/api/search/messages?${params}`, options)
  }

  getAllNotifPrefs(): Promise<{ prefs: Record<string, string>; serverPrefs: Record<string, string> }> {
    return this.get('/api/notif-prefs/mine')
  }

  getNotifPref(channelId: string): Promise<{ level: string }> {
    return this.get(`/api/channels/${channelId}/notifications`)
  }

  setNotifPref(channelId: string, level: string): Promise<{ level: string }> {
    return this.request('PUT', `/api/channels/${channelId}/notifications`, {
      level
    })
  }

  resetNotifPref(channelId: string): Promise<{ level: string }> {
    return this.request('DELETE', `/api/channels/${channelId}/notifications`)
  }

  getServerNotifPref(serverId: string): Promise<{ level: string }> {
    return this.get(`/api/servers/${serverId}/notifications`)
  }

  setServerNotifPref(serverId: string, level: string): Promise<{ level: string }> {
    return this.request('PUT', `/api/servers/${serverId}/notifications`, { level })
  }

  resetServerNotifPref(serverId: string): Promise<{ level: string }> {
    return this.request('DELETE', `/api/servers/${serverId}/notifications`)
  }

  getAuditLog(
    serverId: string,
    limit?: number,
    cursor?: string,
    filters?: { search?: string; action?: string }
  ): Promise<{ entries: AuditLogEntry[]; hasMore: boolean; nextCursor?: string | null }> {
    const params = new URLSearchParams()
    if (limit) params.set('limit', String(limit))
    if (cursor) params.set('cursor', cursor)
    if (filters?.search) params.set('search', filters.search)
    if (filters?.action) params.set('action', filters.action)
    const qs = params.toString()
    return this.get(`/api/servers/${serverId}/audit-log${qs ? `?${qs}` : ''}`)
  }

  createWebhook(channelId: string, name: string): Promise<Webhook> {
    return this.post(`/api/channels/${channelId}/webhooks`, { name })
  }

  getWebhooks(channelId: string): Promise<Webhook[]> {
    return this.get(`/api/channels/${channelId}/webhooks`)
  }

  deleteWebhook(webhookId: string): Promise<void> {
    return this.delete(`/api/webhooks/${webhookId}`)
  }

  updateServer(
    serverId: string,
    data: {
      name?: string
      vanityCode?: string | null
      welcomeChannelId?: string | null
      welcomeMessage?: string | null
      afkChannelId?: string | null
      afkTimeout?: number
      xpEnabled?: boolean
    }
  ): Promise<unknown> {
    return this.patch(`/api/servers/${serverId}`, data)
  }

  async uploadServerIcon(serverId: string, file: File): Promise<unknown> {
    return this.fetchWithFormData<unknown>(`/api/servers/${serverId}/icon`, 'icon', file)
  }

  deleteServerIcon(serverId: string): Promise<unknown> {
    return this.delete(`/api/servers/${serverId}/icon`)
  }

  uploadServerAvatar(serverId: string, userId: string, file: File): Promise<ServerProfile> {
    return this.fetchWithFormData<ServerProfile>(`/api/servers/${serverId}/members/${userId}/avatar`, 'avatar', file)
  }

  deleteServerAvatar(serverId: string, userId: string): Promise<ServerProfile> {
    return this.delete<ServerProfile>(`/api/servers/${serverId}/members/${userId}/avatar`)
  }

  listSavedReplies(serverId: string): Promise<{ id: string; name: string; body: string }[]> {
    return this.get(`/api/servers/${serverId}/saved-replies`)
  }

  createSavedReply(serverId: string, data: { name: string; body: string }) {
    return this.post<{ id: string; name: string; body: string }>(`/api/servers/${serverId}/saved-replies`, data)
  }

  updateSavedReply(serverId: string, id: string, data: { name?: string; body?: string }) {
    return this.patch<{ id: string; name: string; body: string }>(`/api/servers/${serverId}/saved-replies/${id}`, data)
  }

  deleteSavedReply(serverId: string, id: string): Promise<void> {
    return this.delete<void>(`/api/servers/${serverId}/saved-replies/${id}`)
  }

  createReminder(data: { messageId?: string; eventId?: string; fireAt: string }) {
    return this.post('/api/reminders', data)
  }

  cancelReminder(target: { messageId?: string; eventId?: string }): Promise<void> {
    const params = new URLSearchParams()
    if (target.messageId) params.set('messageId', target.messageId)
    if (target.eventId) params.set('eventId', target.eventId)
    return this.delete<void>(`/api/reminders?${params}`)
  }

  setForumAnswer(channelId: string, postId: string, messageId: string | null) {
    return this.put<ForumPost>(`/api/channels/${channelId}/posts/${postId}/answer`, { messageId })
  }

  deleteServer(serverId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}`)
  }

  getXpLeaderboard(
    serverId: string,
    limit?: number
  ): Promise<
    Array<{
      rank: number
      userId: string
      xp: number
      level: number
      user: {
        id: string
        username: string
        displayName: string | null
        avatarUrl: string | null
        isBot: boolean
      }
    }>
  > {
    const qs = limit ? `?limit=${limit}` : ''
    return this.get(`/api/servers/${serverId}/xp/leaderboard${qs}`)
  }

  getMyXpProgress(serverId: string): Promise<{
    xp: number
    level: number
    xpIntoLevel: number
    xpNeededForLevel: number
    nextLevelAt: number
  }> {
    return this.get(`/api/servers/${serverId}/xp/me`)
  }

  getMemberXpProgress(
    serverId: string,
    userId: string
  ): Promise<{
    xp: number
    level: number
    xpIntoLevel: number
    xpNeededForLevel: number
    nextLevelAt: number
  }> {
    return this.get(`/api/servers/${serverId}/members/${userId}/xp`)
  }

  leaveServer(serverId: string): Promise<void> {
    return this.post(`/api/servers/${serverId}/leave`)
  }

  updateMemberRoles(serverId: string, userId: string, roleIds: string[]): Promise<unknown> {
    return this.patch(`/api/servers/${serverId}/members/${userId}/roles`, {
      roleIds
    })
  }

  kickMember(serverId: string, userId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}/members/${userId}`)
  }

  banMember(serverId: string, userId: string, reason?: string): Promise<void> {
    return this.post(`/api/servers/${serverId}/bans/${userId}`, { reason })
  }

  unbanMember(serverId: string, userId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}/bans/${userId}`)
  }

  timeoutMember(serverId: string, userId: string, duration: number, reason?: string): Promise<{ mutedUntil: string }> {
    return this.post(`/api/servers/${serverId}/members/${userId}/timeout`, {
      duration,
      ...(reason ? { reason } : {})
    })
  }

  removeTimeout(serverId: string, userId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}/members/${userId}/timeout`)
  }

  getBans(serverId: string): Promise<
    Array<{
      id: string
      userId: string
      user: { id: string; username: string; displayName: string | null; avatarUrl: string | null }
      bannedBy: { id: string; username: string; displayName: string | null }
      reason: string | null
      createdAt: string
    }>
  > {
    return this.get(`/api/servers/${serverId}/bans`)
  }

  updateChannel(
    serverId: string,
    channelId: string,
    data: {
      name?: string
      position?: number
      description?: string | null
      categoryId?: string | null
      isArchived?: boolean
      defaultSortOrder?: 'latest_activity' | 'newest'
      defaultLayout?: 'list' | 'grid'
      postGuidelines?: string | null
      requireTags?: boolean
    }
  ): Promise<unknown> {
    return this.patch(`/api/servers/${serverId}/channels/${channelId}`, data)
  }

  getChannelAttachments(
    serverId: string,
    channelId: string,
    kind: 'media' | 'files',
    page: number,
    limit = 30
  ): Promise<{ items: Attachment[]; total: number }> {
    const params = new URLSearchParams({ kind, page: String(page), limit: String(limit) })
    return this.get(`/api/servers/${serverId}/channels/${channelId}/attachments?${params}`)
  }

  getForumTags(channelId: string): Promise<ForumTag[]> {
    return this.get(`/api/channels/${channelId}/tags`)
  }

  createForumTag(channelId: string, data: { name: string; color?: string }): Promise<ForumTag> {
    return this.post(`/api/channels/${channelId}/tags`, data)
  }

  updateForumTag(channelId: string, tagId: string, data: { name?: string; color?: string | null }): Promise<ForumTag> {
    return this.patch(`/api/channels/${channelId}/tags/${tagId}`, data)
  }

  deleteForumTag(channelId: string, tagId: string): Promise<{ id: string; deleted: boolean }> {
    return this.delete(`/api/channels/${channelId}/tags/${tagId}`)
  }

  deleteChannel(serverId: string, channelId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}/channels/${channelId}`)
  }

  reorderChannels(serverId: string, channelIds: string[]): Promise<void> {
    return this.patch(`/api/servers/${serverId}/channels/reorder`, {
      channelIds
    })
  }

  createCategory(serverId: string, name: string): Promise<ChannelCategory> {
    return this.post(`/api/servers/${serverId}/categories`, { name })
  }

  updateCategory(
    serverId: string,
    categoryId: string,
    data: { name?: string; position?: number }
  ): Promise<ChannelCategory> {
    return this.patch(`/api/servers/${serverId}/categories/${categoryId}`, data)
  }

  deleteCategory(serverId: string, categoryId: string): Promise<void> {
    return this.request<void>('DELETE', `/api/servers/${serverId}/categories/${categoryId}`)
  }

  reorderCategories(serverId: string, categoryIds: string[]): Promise<void> {
    return this.patch(`/api/servers/${serverId}/categories/reorder`, { categoryIds })
  }

  getDmConversations(): Promise<DmConversation[]> {
    return this.get('/api/dm')
  }

  createDm(recipientId: string): Promise<DmConversation> {
    return this.post('/api/dm', { recipientId })
  }

  createGroupDm(memberIds: string[], groupName?: string): Promise<DmConversation> {
    return this.post('/api/dm/group', { memberIds, groupName })
  }

  getDmConversation(id: string): Promise<DmConversation> {
    return this.get(`/api/dm/${id}`)
  }

  getDmAttachments(
    conversationId: string,
    kind: 'media' | 'files',
    page: number,
    limit = 30
  ): Promise<{
    items: import('./types').ConversationAttachment[]
    total: number
  }> {
    const params = new URLSearchParams({ kind, page: String(page), limit: String(limit) })
    return this.get(`/api/dm/${conversationId}/attachments?${params}`)
  }

  getDmLinks(
    conversationId: string,
    page: number,
    limit = 30
  ): Promise<{ items: import('./types').ConversationLinkMessage[]; total: number }> {
    const params = new URLSearchParams({ page: String(page), limit: String(limit) })
    return this.get(`/api/dm/${conversationId}/links?${params}`)
  }

  closeDm(conversationId: string): Promise<void> {
    return this.patch(`/api/dm/${conversationId}/close`)
  }

  updateDmPreferences(
    conversationId: string,
    data: { isFavorite?: boolean; muted?: boolean }
  ): Promise<DmConversation> {
    return this.patch(`/api/dm/${conversationId}/preferences`, data)
  }

  updateGroupDm(conversationId: string, data: { groupName: string | null }): Promise<DmConversation> {
    return this.patch(`/api/dm/${conversationId}/group`, data)
  }

  uploadGroupDmAvatar(conversationId: string, file: File): Promise<DmConversation> {
    return this.fetchWithFormData(`/api/dm/${conversationId}/avatar`, 'avatar', file)
  }

  removeGroupDmAvatar(conversationId: string): Promise<DmConversation> {
    return this.delete(`/api/dm/${conversationId}/avatar`)
  }

  addGroupDmMembers(conversationId: string, memberIds: string[]): Promise<DmConversation> {
    return this.post(`/api/dm/${conversationId}/members`, { memberIds })
  }

  leaveGroupDm(conversationId: string): Promise<{ ok: boolean }> {
    return this.post(`/api/dm/${conversationId}/leave`)
  }

  markDmUnread(conversationId: string): Promise<{ ok: boolean }> {
    return this.request('PUT', `/api/dm/${conversationId}/unread`)
  }

  getDmReadStates(conversationId: string): Promise<{ userId: string; lastReadAt: string }[]> {
    return this.get(`/api/dm/${conversationId}/read-states`)
  }

  getDmMessages(
    conversationId: string,
    cursor?: string,
    limit = 50,
    signal?: AbortSignal
  ): Promise<{ messages: Message[]; hasMore: boolean }> {
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    params.set('limit', String(limit))
    const qs = params.toString()
    return this.get(`/api/dm/${conversationId}/messages${qs ? `?${qs}` : ''}`, signal ? { signal } : undefined)
  }

  getDmMessagesAfter(
    conversationId: string,
    afterId: string,
    limit = 50
  ): Promise<{ messages: Message[]; hasMore: boolean; hasNewer: boolean }> {
    return this.get(`/api/dm/${conversationId}/messages?after=${afterId}&limit=${limit}`)
  }

  getDmMessagesAround(
    conversationId: string,
    messageId: string,
    limit = 50,
    signal?: AbortSignal
  ): Promise<{ messages: Message[]; hasMore: boolean; hasNewer: boolean }> {
    return this.get(`/api/dm/${conversationId}/messages?around=${messageId}&limit=${limit}`, signal ? { signal } : undefined)
  }

  getReadStates(): Promise<{
    channels: {
      channelId: string
      serverId: string
      mentionCount: number
      unreadCount: number
      lastReadAt: string
      firstUnreadMessageId: string | null
    }[]
    dms: {
      conversationId: string
      mentionCount: number
      unreadCount: number
      lastReadAt: string
      firstUnreadMessageId: string | null
    }[]
  }> {
    return this.get('/api/read-states')
  }

  ackServer(serverId: string): Promise<{ ok: boolean }> {
    return this.request('PUT', `/api/servers/${serverId}/ack`)
  }

  ackChannel(channelId: string, boundary?: ReadBoundary): Promise<{ ok: boolean }> {
    return this.request('PUT', `/api/channels/${channelId}/ack`, boundary, false, undefined, !boundary)
  }

  ackDm(conversationId: string, boundary?: ReadBoundary): Promise<{ ok: boolean }> {
    return this.request('PUT', `/api/dm/${conversationId}/ack`, boundary, false, undefined, !boundary)
  }

  getSessions(): Promise<ActiveSession[]> {
    return this.get('/api/auth/sessions')
  }

  revokeSession(id: string): Promise<{ message: string }> {
    return this.request('DELETE', `/api/auth/sessions/${id}`)
  }

  revokeAllSessions(refreshToken: string): Promise<{ message: string }> {
    return this.request('DELETE', '/api/auth/sessions', { refreshToken })
  }

  getServerEvents(
    serverId: string,
    cursor?: string,
    afterId?: string
  ): Promise<{ events: ServerEvent[]; hasMore: boolean; nextCursor: string | null; nextAfterId: string | null }> {
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    if (afterId) params.set('afterId', afterId)
    const qs = params.toString()
    return this.get(`/api/servers/${serverId}/events${qs ? `?${qs}` : ''}`)
  }

  getServerEvent(serverId: string, eventId: string): Promise<ServerEvent> {
    return this.get(`/api/servers/${serverId}/events/${eventId}`)
  }

  createServerEvent(serverId: string, data: CreateEventInput): Promise<ServerEvent> {
    return this.post(`/api/servers/${serverId}/events`, data)
  }

  updateServerEvent(serverId: string, eventId: string, data: UpdateEventInput): Promise<ServerEvent> {
    return this.put(`/api/servers/${serverId}/events/${eventId}`, data)
  }

  cancelServerEvent(serverId: string, eventId: string): Promise<ServerEvent> {
    return this.post(`/api/servers/${serverId}/events/${eventId}/cancel`)
  }

  toggleEventInterest(serverId: string, eventId: string): Promise<{ interested: boolean; count: number }> {
    return this.post(`/api/servers/${serverId}/events/${eventId}/interest`)
  }

  getEventInterestedUsers(
    serverId: string,
    eventId: string
  ): Promise<
    { userId: string; user: { id: string; username: string; displayName: string | null; avatarUrl: string | null } }[]
  > {
    return this.get(`/api/servers/${serverId}/events/${eventId}/interested`)
  }

  // Bot management
  createBot(data: {
    username: string
    displayName: string
    description?: string
    public?: boolean
  }): Promise<BotApplication & { token: string }> {
    return this.post('/api/bots', data)
  }

  listOwnBots(): Promise<BotApplication[]> {
    return this.get('/api/bots')
  }

  getBot(botId: string): Promise<BotApplication> {
    return this.get(`/api/bots/${botId}`)
  }

  updateBot(
    botId: string,
    data: { displayName?: string; description?: string; public?: boolean }
  ): Promise<BotApplication> {
    return this.patch(`/api/bots/${botId}`, data)
  }

  deleteBot(botId: string): Promise<void> {
    return this.delete(`/api/bots/${botId}`)
  }

  regenerateBotToken(botId: string): Promise<{ token: string }> {
    return this.post(`/api/bots/${botId}/regenerate-token`)
  }

  searchBots(
    query: string
  ): Promise<{ id: string; username: string; displayName: string | null; avatarUrl: string | null }[]> {
    return this.get(`/api/bots/search?q=${encodeURIComponent(query)}`)
  }

  // Server bot management
  addBotToServer(serverId: string, username: string): Promise<unknown> {
    return this.post(`/api/servers/${serverId}/bots`, { username })
  }

  removeBotFromServer(serverId: string, botUserId: string): Promise<void> {
    return this.delete(`/api/servers/${serverId}/bots/${botUserId}`)
  }

  listServerBots(serverId: string): Promise<
    {
      userId: string
      user: { id: string; username: string; displayName: string | null; avatarUrl: string | null; isBot: boolean }
      joinedAt: string
      roles: { id: string; name: string; color: string | null }[]
    }[]
  > {
    return this.get(`/api/servers/${serverId}/bots`)
  }

  // Bot commands
  getServerBotCommands(serverId: string, channelId?: string): Promise<BotCommandWithBot[]> {
    const qs = channelId ? `?channelId=${channelId}` : ''
    return this.get(`/api/servers/${serverId}/bot-commands${qs}`)
  }

  getBotUserCommands(botUserId: string): Promise<BotCommandWithBot[]> {
    return this.get(`/api/bots/user/${botUserId}/commands`)
  }

  getInbox(view: InboxView, cursor?: string): Promise<InboxPage> {
    const query = new URLSearchParams({ view, limit: '30' })
    if (cursor) query.set('cursor', cursor)
    return this.get(`/api/inbox?${query}`)
  }

  getInboxSession(): Promise<InboxSessionResult> {
    return this.get('/api/inbox/session')
  }

  startInboxSession(view: InboxView, replace = false): Promise<InboxSessionResult> {
    return this.post('/api/inbox/session', { view, replace })
  }

  saveInboxAnchor(id: string, revision: number, target: InboxTarget): Promise<InboxSessionResult> {
    return this.request('PUT', '/api/inbox/session/anchor', { id, revision, target })
  }

  advanceInboxSession(id: string, revision: number, action: 'done' | 'later' | 'skip'): Promise<InboxSessionResult> {
    return this.post('/api/inbox/session/advance', { id, revision, action })
  }

  saveInboxLater(target: InboxTarget): Promise<{ ok: true }> {
    return this.request('PUT', '/api/inbox/later', { target })
  }

  removeInboxLater(target: InboxTarget): Promise<{ ok: true }> {
    return this.request('DELETE', '/api/inbox/later', { target })
  }

  markInboxRead(target: InboxTarget, throughAt: string): Promise<{ ok: true }> {
    return this.post('/api/inbox/read', { target, throughAt })
  }

  getInAppNotifications(params?: { limit?: number; cursor?: string }): Promise<{
    items: InAppNotificationDto[]
    nextCursor?: string
  }> {
    const qs = new URLSearchParams()
    if (params?.limit) qs.set('limit', String(params.limit))
    if (params?.cursor) qs.set('cursor', params.cursor)
    const s = qs.toString()
    return this.get(`/api/notifications${s ? `?${s}` : ''}`)
  }

  getInAppNotificationUnreadCount(): Promise<{
    count: number
    serverCounts?: Record<string, number>
    reactions?: ReactionActivity[]
  }> {
    return this.get('/api/notifications/unread-count')
  }

  reconcileMessageAlerts(urls: string[]): Promise<{ urls: string[] }> {
    return this.request('POST', '/api/push/reconcile-alerts', { urls }, false, undefined, false)
  }

  markReactionsSeen(reactions: ReactionActivityVersion[]): Promise<{ ids: string[]; readAt: string }> {
    return this.request('POST', '/api/notifications/reactions/seen', { reactions }, false, undefined, false)
  }

  markInAppNotificationRead(id: string): Promise<InAppNotificationDto> {
    return this.patch(`/api/notifications/${id}/read`, {})
  }

  markAllInAppNotificationsRead(): Promise<{ updated: number }> {
    return this.post('/api/notifications/read-all', {})
  }
}
