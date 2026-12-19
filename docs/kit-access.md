# Kit access

How to control who can publish and release on a Chthonios server. A release changes the instructions every agent follows,
and can run code on people's machines, so protect it before you share the server. This page is for the server's
administrator.

- [Before you start](#before-you-start)
- [Who needs what](#who-needs-what)
- [1. Improvers](#1-improvers)
- [2. Releasers](#2-releasers)
- [3. Administrators](#3-administrators)
- [4. Readers, if reading is bound](#4-readers-if-reading-is-bound)
- [5. The roles themselves](#5-the-roles-themselves)
- [Check the result](#check-the-result)
- [Rules to remember](#rules-to-remember)

## Before you start

Know the main rule of Chthonios access control. **A verb on a kind is open to everyone until a role binding covers it.**
Once one does, it is closed to everybody the bindings do not name. The service's
[RBAC page](https://github.com/craigparra/chthonios/blob/main/docs/iac/rbac.md) has the rest.

- Load the kit vocabulary first. The server refuses a role that names a kind it does not know.
- Copy names exactly. Write `Release`, not `releases`, and `create`, not `CREATE`. The server misses some mistakes, and
  a verb it misses stays open with no error.
- Replace the group names below with your own.
- If `Namespace` is bound on your server, create the namespace `context-kit` yourself. Otherwise the first publish
  creates it.

Save each step to a file and send it to the service.

```sh
curl -sS -X POST "$CHTHONIOS_BASE/resources" -H 'Content-Type: application/yaml' --data-binary @improvers.yaml
```

Add your credentials, such as `-H "Authorization: Bearer $TOKEN"`, if the server asks for them.

## Who needs what

| Who | Needs |
|---|---|
| Improvers, who publish drafts | `create` on `Document`, `Version`, `Skill`, `HookHandler` and `PersonaProfile` |
| Releasers | The same, and `create` and `update` on `Release` |
| Administrators | The improvers' `create`, `update` and `delete` on the same kinds, and `delete` on `Release` |
| Everyone who loads the kit | `get` and `list` on all of them, only if your server binds reading |

## 1. Improvers

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-contributor, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Skill, HookHandler, PersonaProfile]
      verbs: [create]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [create]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-contributors, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-contributors, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

## 2. Releasers

Releasers publish too, so the second binding gives them the improvers' role.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-releaser, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Release]
      verbs: [create, update]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-releasers, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-releasers, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-releaser, apiGroup: rbac.chthonios.org}
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-releasers-contribute, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-releasers, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

## 3. Administrators

Binding `create` leaves `update` and `delete` open. This role closes them for everybody else.

Only an administrator can repair a damaged document. They publish the same files again, which is an `update` on the
server. The second binding lets them replace a missing document.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-admin, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Skill, HookHandler, PersonaProfile]
      verbs: [update, delete]
    - apiGroups: [kit.chthonios.org]
      resources: [Release]
      verbs: [delete]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [update, delete]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-admins, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-admin, apiGroup: rbac.chthonios.org}
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-admins-contribute, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-contributor, apiGroup: rbac.chthonios.org}
```

Keep `delete` on `Release` to administrators. If someone deletes the release of a retired item, its packaged copy loads
again, which undoes the retirement.

## 4. Readers, if reading is bound

Reading is open while no binding covers `get` and `list`. A role with `*` on `*`, such as `super`, covers them. Everyone
else is then refused, and their agents fall back to the packaged copies. If your server has such a role, add this one.
It covers publishers too, because publishing reads versions first.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-reader, namespace: context-kit}
spec:
  rules:
    - apiGroups: [kit.chthonios.org]
      resources: [Version, Release, Skill, HookHandler, PersonaProfile]
      verbs: [get, list]
    - apiGroups: [iac.chthonios.org]
      resources: [Document]
      verbs: [get, list]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-readers, namespace: context-kit}
spec:
  subjects:
    - {kind: Group, name: system:authenticated, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-reader, apiGroup: rbac.chthonios.org}
```

`Namespace` needs no grant. Publishing treats a refused `list` of it as present.

## 5. The roles themselves

Nothing so far protects the roles. `Role` and `RoleBinding` are kinds as well, and they stay open until something covers
them. Anyone could delete `kit-releasers` or add a binding for themselves.

A binding in `context-kit` is not enough. One in `default` applies in every namespace, and grants add up. Bind the
kinds in `default`.

> **This affects the whole server.** Only this group can then change any role or binding. Apply it last, as a member of
> the group or as the bootstrap user, or you lock yourself out. Check with `list_resources` whether the server already
> has such a binding, for example in its `super` role.

```yaml
apiVersion: rbac.chthonios.org/v1
kind: Role
metadata: {name: kit-rbac-admin, namespace: default}
spec:
  rules:
    - apiGroups: [rbac.chthonios.org]
      resources: [Role, RoleBinding]
      verbs: [create, update, delete]
---
apiVersion: rbac.chthonios.org/v1
kind: RoleBinding
metadata: {name: kit-rbac-admins, namespace: default}
spec:
  subjects:
    - {kind: Group, name: kit-administrators, apiGroup: rbac.chthonios.org}
  roleRef: {kind: Role, name: kit-rbac-admin, apiGroup: rbac.chthonios.org}
```

## Check the result

Ask an agent to call `config_info`, or read its result yourself.

| Field | Is true when |
|---|---|
| `releaseProtected` | Bindings in `context-kit` or `default` cover `create` and `update` on `Release`, and none opens them to unauthenticated users |
| `rolesProtected` | Bindings in `default` cover `create`, `update` and `delete` on `Role`, and `create` and `delete` on `RoleBinding`, and none opens them to unauthenticated users |

If a field is false, `config_info` gives a warning. If the rules could not be read, both are null and a `note` says why.

It does not check reading, `delete` on `Release`, or the `update` and `delete` grants on documents and versions. Check
those yourself.

Both fields must be true before [hook handlers](hooks.md#before-you-enable-handlers) run automatically.

## Rules to remember

- **Groups:** `Release`, `Version`, `Skill`, `HookHandler` and `PersonaProfile` are in `kit.chthonios.org`. `Document`
  and `Namespace` are in `iac.chthonios.org`. `Role` and `RoleBinding` are in `rbac.chthonios.org`.
- **Subjects:** a `User` or `Group` uses the `apiGroup` `rbac.chthonios.org`. A `Cryptograph` uses `iac.chthonios.org`.
- **Special groups:** `system:unauthenticated` opens a verb to everyone. `system:authenticated` opens it to anyone who
  signs in.
- **Changing a binding:** you cannot update one. The server answers 400. Add the new binding, then delete the old one,
  so the verb is never open in between.
- **Deleting a role:** its bindings stay and do nothing. The verbs they covered open again if nothing else covers them.
  The server does refuse a new binding to a role that does not exist.
