#!/usr/bin/env bash

set -euo pipefail

ROOT_DIR="/srv/homelab"
MAIN_ENV="${ROOT_DIR}/env/.env"
GUAC_ENV="${ROOT_DIR}/env/.env.guacamole"

if [[ ! -f "${MAIN_ENV}" || ! -f "${GUAC_ENV}" ]]; then
  echo "Missing env files." >&2
  exit 1
fi

set -a
source "${MAIN_ENV}"
source "${GUAC_ENV}"
set +a

POSTGRESQL_USERNAME="${POSTGRESQL_USERNAME:-${POSTGRESQL_USER:-}}"

if [[ -z "${POSTGRESQL_USERNAME}" ]]; then
  echo "POSTGRESQL_USERNAME is required." >&2
  exit 1
fi

if ! command -v docker >/dev/null 2>&1; then
  echo "docker is required." >&2
  exit 1
fi

admin_hash="$(printf '%s' "${GUACAMOLE_ADMIN_PASSWORD}" | openssl dgst -sha256 -r | awk '{print $1}')"

docker exec -i postgres psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d postgres <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${POSTGRESQL_USERNAME}') THEN
    CREATE ROLE ${POSTGRESQL_USERNAME} LOGIN PASSWORD '${POSTGRESQL_PASSWORD}';
  ELSE
    ALTER ROLE ${POSTGRESQL_USERNAME} WITH LOGIN PASSWORD '${POSTGRESQL_PASSWORD}';
  END IF;
END
\$\$;

SELECT 'CREATE DATABASE ${POSTGRESQL_DATABASE} OWNER ${POSTGRESQL_USERNAME}'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = '${POSTGRESQL_DATABASE}')
\gexec

ALTER DATABASE ${POSTGRESQL_DATABASE} OWNER TO ${POSTGRESQL_USERNAME};
GRANT ALL PRIVILEGES ON DATABASE ${POSTGRESQL_DATABASE} TO ${POSTGRESQL_USERNAME};
SQL

schema_present="$(
  docker exec -i postgres psql -tA -U "${POSTGRES_USER}" -d "${POSTGRESQL_DATABASE}" \
    -c "SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'guacamole_user');"
)"

if [[ "${schema_present}" != "t" ]]; then
  docker run --rm guacamole/guacamole:latest /opt/guacamole/bin/initdb.sh --postgresql \
    | docker exec -e PGPASSWORD="${POSTGRESQL_PASSWORD}" -i postgres \
        psql -v ON_ERROR_STOP=1 -U "${POSTGRESQL_USERNAME}" -d "${POSTGRESQL_DATABASE}"
fi

docker exec -i postgres psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER}" -d "${POSTGRESQL_DATABASE}" <<SQL
ALTER SCHEMA public OWNER TO ${POSTGRESQL_USERNAME};
GRANT ALL ON SCHEMA public TO ${POSTGRESQL_USERNAME};
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${POSTGRESQL_USERNAME};
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${POSTGRESQL_USERNAME};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO ${POSTGRESQL_USERNAME};
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO ${POSTGRESQL_USERNAME};

DO \$\$
DECLARE
  admin_entity_id integer;
  admin_user_id integer;
  host_connection_id integer;
BEGIN
  SELECT entity_id INTO admin_entity_id
  FROM guacamole_entity
  WHERE name = '${GUACAMOLE_ADMIN_USER}' AND type = 'USER';

  IF admin_entity_id IS NULL THEN
    INSERT INTO guacamole_entity (name, type)
    VALUES ('${GUACAMOLE_ADMIN_USER}', 'USER')
    RETURNING entity_id INTO admin_entity_id;
  END IF;

  SELECT user_id INTO admin_user_id
  FROM guacamole_user
  WHERE entity_id = admin_entity_id;

  IF admin_user_id IS NULL THEN
    INSERT INTO guacamole_user (
      entity_id,
      password_hash,
      password_salt,
      password_date,
      disabled,
      expired,
      full_name
    )
    VALUES (
      admin_entity_id,
      decode('${admin_hash}', 'hex'),
      NULL,
      CURRENT_TIMESTAMP,
      FALSE,
      FALSE,
      'Homelab Desktop Admin'
    )
    RETURNING user_id INTO admin_user_id;
  ELSE
    UPDATE guacamole_user
    SET password_hash = decode('${admin_hash}', 'hex'),
        password_salt = NULL,
        password_date = CURRENT_TIMESTAMP,
        disabled = FALSE,
        expired = FALSE,
        full_name = 'Homelab Desktop Admin'
    WHERE user_id = admin_user_id;
  END IF;

  UPDATE guacamole_user
  SET disabled = TRUE
  WHERE entity_id = (
    SELECT entity_id
    FROM guacamole_entity
    WHERE name = 'guacadmin' AND type = 'USER'
  )
  AND '${GUACAMOLE_ADMIN_USER}' <> 'guacadmin';

  SELECT connection_id INTO host_connection_id
  FROM guacamole_connection
  WHERE connection_name = 'Host Desktop'
  ORDER BY connection_id
  LIMIT 1;

  IF host_connection_id IS NULL THEN
    INSERT INTO guacamole_connection (connection_name, protocol)
    VALUES ('Host Desktop', 'rdp')
    RETURNING connection_id INTO host_connection_id;
  ELSE
    UPDATE guacamole_connection
    SET protocol = 'rdp'
    WHERE connection_id = host_connection_id;
  END IF;

  DELETE FROM guacamole_connection_parameter
  WHERE connection_id = host_connection_id
    AND parameter_name IN (
      'hostname',
      'port',
      'username',
      'password',
      'security',
      'ignore-cert',
      'resize-method',
      'color-depth'
    );

  INSERT INTO guacamole_connection_parameter (connection_id, parameter_name, parameter_value)
  VALUES
    (host_connection_id, 'hostname', '${GUACAMOLE_RDP_HOST}'),
    (host_connection_id, 'port', '${GUACAMOLE_RDP_PORT}'),
    (host_connection_id, 'username', '${GUACAMOLE_RDP_USERNAME}'),
    (host_connection_id, 'password', '${GUACAMOLE_RDP_PASSWORD}'),
    (host_connection_id, 'security', 'any'),
    (host_connection_id, 'ignore-cert', 'true'),
    (host_connection_id, 'resize-method', 'display-update'),
    (host_connection_id, 'color-depth', '32');
END
\$\$;

INSERT INTO guacamole_system_permission (entity_id, permission)
SELECT entity.entity_id, permission.permission::guacamole_system_permission_type
FROM guacamole_entity entity
JOIN (
  VALUES
    ('CREATE_CONNECTION'),
    ('CREATE_CONNECTION_GROUP'),
    ('CREATE_SHARING_PROFILE'),
    ('CREATE_USER'),
    ('CREATE_USER_GROUP'),
    ('ADMINISTER')
) AS permission (permission) ON TRUE
WHERE entity.name = '${GUACAMOLE_ADMIN_USER}' AND entity.type = 'USER'
ON CONFLICT DO NOTHING;

INSERT INTO guacamole_user_permission (entity_id, affected_user_id, permission)
SELECT entity.entity_id, guacamole_user.user_id, permission.permission::guacamole_object_permission_type
FROM guacamole_entity entity
JOIN guacamole_user ON guacamole_user.entity_id = entity.entity_id
JOIN (
  VALUES
    ('READ'),
    ('UPDATE'),
    ('ADMINISTER')
) AS permission (permission) ON TRUE
WHERE entity.name = '${GUACAMOLE_ADMIN_USER}' AND entity.type = 'USER'
ON CONFLICT DO NOTHING;

INSERT INTO guacamole_connection_permission (entity_id, connection_id, permission)
SELECT entity.entity_id, connection.connection_id, permission.permission::guacamole_object_permission_type
FROM guacamole_entity entity
JOIN guacamole_connection connection ON connection.connection_name = 'Host Desktop'
JOIN (
  VALUES
    ('READ'),
    ('UPDATE'),
    ('ADMINISTER')
) AS permission (permission) ON TRUE
WHERE entity.name = '${GUACAMOLE_ADMIN_USER}' AND entity.type = 'USER'
ON CONFLICT DO NOTHING;
SQL

echo "Guacamole database, admin account and Host Desktop connection are ready."
