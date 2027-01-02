#!/usr/bin/env bash

# Immutable alpha manifest validation and environment loading helpers.

validate_alpha_release_manifest() {
  local manifest_file="$1"
  local expected_sha="$2"
  local expected_version="$3"
  local expected_manifest_sha256="$4"
  local expected_registry="$5"
  local actual_manifest_sha256

  actual_manifest_sha256="$(sha256sum "${manifest_file}" | awk '{print $1}')"
  if [[ "${actual_manifest_sha256}" != "${expected_manifest_sha256}" ]]; then
    echo "[alpha-release] Manifest checksum mismatch" >&2
    return 1
  fi

  jq -e \
    --arg sha "${expected_sha}" \
    --arg version "${expected_version}" \
    --arg registry "${expected_registry}" \
    '
      .schemaVersion == 1 and
      .environment == "alpha" and
      .release.sha == $sha and
      .release.version == $version and
      (.release.createdAt | type == "string" and length > 0) and
      .source.key == ("releases/" + $sha + ".tar.gz") and
      (.source.bucket | type == "string" and length > 0) and
      (.source.versionId | type == "string" and length > 0) and
      (.source.sha256 | test("^[0-9a-f]{64}$")) and
      .database.migrationPolicy == "task168-stageAIntermediate" and
      .database.rollbackMode == "canonical-intermediate-only" and
      .database.compatibilityCheck == "expand-contract-sql-v1" and
      ((.database.migrationValidatedFrom == null) or (.database.migrationValidatedFrom | test("^[0-9a-f]{40}$"))) and
      ((.database.rollbackCompatibleWith == null) or (.database.rollbackCompatibleWith | test("^[0-9a-f]{40}$"))) and
      .database.task168.stage == "stageAIntermediate" and
      .database.task168.schemaSha256 == "91222f64cf30dd15169a17cf5eb096c446861c5f578a31c51d44c92b3a321f3f" and
      .database.task168.runtimeClientSchemaSha256 == .database.task168.schemaSha256 and
      .database.task168.cutoverArchiveSha256 == "829cbb214afc26c417947c864fd477647498003e06915ca20b4d2f8b44b80c4b" and
      .database.task168.cutoverManifestSha256 == "b270be3c365ad780a2988ccf16f4850c15807ebc3eb9eb763f2bcdd0418f2f74" and
      (.database.task168.migrations | length == 10) and
      ((.database.task168.recoveryFrom == null) or (.database.task168.recoveryFrom | type == "object" and (.releaseSha | test("^[0-9a-f]{40}$")) and (.cutoverReport | type == "string" and length > 0) and (.quiesceReceipt | type == "string" and length > 0) and (.backupReceipt | type == "string" and length > 0) and (.backupPath | type == "string" and length > 0) and (.cutoverReportSha256 | test("^[0-9a-f]{64}$")) and (.quiesceReceiptSha256 | test("^[0-9a-f]{64}$")) and (.backupReceiptSha256 | test("^[0-9a-f]{64}$")) and (.backupSha256 | test("^[0-9a-f]{64}$")))) and
      ([.database.task168.migrations[] | (.name | test("^[0-9]{14}_v1_")) and (.sha256 | test("^[0-9a-f]{64}$"))] | all) and
      .images.api.repository == ($registry + "/teameet-alpha-v1-api") and
      .images.web.repository == ($registry + "/teameet-alpha-v1-web") and
      (.images.api.digest | test("^sha256:[0-9a-f]{64}$")) and
      (.images.web.digest | test("^sha256:[0-9a-f]{64}$")) and
      .images.api.uri == (.images.api.repository + "@" + .images.api.digest) and
      .images.web.uri == (.images.web.repository + "@" + .images.web.digest)
      and .images.cutoverTool.repository == ($registry + "/teameet-alpha-v1-api") and
      (.images.cutoverTool.digest | test("^sha256:[0-9a-f]{64}$")) and
      .images.cutoverTool.uri == (.images.cutoverTool.repository + "@" + .images.cutoverTool.digest)
    ' "${manifest_file}" >/dev/null
}

# Task 168 M11 converged (post-StageB): the default release policy is
# "final" — the live schema.prisma is the post-retirement schema and the
# candidate migration source may only add migrations lexically after M11
# (see task168-final-steady-migrate.sh). Unlike the StageA policy this
# validator does not freeze a fixed migration list in the manifest: the
# steady check-only script reads the candidate source tree directly and
# compares it against the live DB ledger at deploy time (L1-L4 in
# deploy/task168-final-steady-migrate.sh), so the manifest only needs to
# bind the schema and the M11 migration file's own checksum.
# Stored pre-chat-block releases remain readable for release history/rollback checks.
# Only explicitly reviewed current/historical schemas are accepted; StageB snapshots stay frozen.
validate_alpha_final_release_manifest() {
  local manifest_file="$1"
  local expected_sha="$2"
  local expected_version="$3"
  local expected_manifest_sha256="$4"
  local expected_registry="$5"
  local actual_manifest_sha256

  actual_manifest_sha256="$(sha256sum "${manifest_file}" | awk '{print $1}')"
  if [[ "${actual_manifest_sha256}" != "${expected_manifest_sha256}" ]]; then
    echo "[alpha-release] Manifest checksum mismatch" >&2
    return 1
  fi

  jq -e \
    --arg sha "${expected_sha}" \
    --arg version "${expected_version}" \
    --arg registry "${expected_registry}" \
    '
      .schemaVersion == 1 and
      .environment == "alpha" and
      .release.sha == $sha and
      .release.version == $version and
      (.release.createdAt | type == "string" and length > 0) and
      .source.key == ("releases/" + $sha + ".tar.gz") and
      (.source.bucket | type == "string" and length > 0) and
      (.source.versionId | type == "string" and length > 0) and
      (.source.sha256 | test("^[0-9a-f]{64}$")) and
      .database.migrationPolicy == "task168-final" and
      .database.rollbackMode == "final-only" and
      .database.compatibilityCheck == "expand-contract-sql-v1" and
      ((.database.migrationValidatedFrom == null) or (.database.migrationValidatedFrom | test("^[0-9a-f]{40}$"))) and
      ((.database.rollbackCompatibleWith == null) or (.database.rollbackCompatibleWith | test("^[0-9a-f]{40}$"))) and
      .database.task168.stage == "final" and
      (.database.task168.schemaSha256 == "e44990c6d17e612b9d93e4ce41a6c5adaacb813ab3c67f75fd4f05b185736f46" or
       .database.task168.schemaSha256 == "158eb655609db3136765f043ddb82b71c6b39319bf09aacf8226fdfa29c0bee0" or
       .database.task168.schemaSha256 == "47787d5dcb991e43e09a8425aae4119011194e7ec2ed3847988417af482ebb57" or
       .database.task168.schemaSha256 == "58b05adaedc4e53461167c4efa1c101e1297297b122db6a173b06f899fb2e7d9" or
       .database.task168.schemaSha256 == "8f732248e1e0bf1882184dd35cec3d5a48a65ce5556c250de486c7e5955ebade" or
       .database.task168.schemaSha256 == "46e4129e4e03b1d74a07bcd7411427b5826114fa2c97ee232db0d9fd8ee207a9" or
       .database.task168.schemaSha256 == "a253cc251952aa69690f275ce2ef6bdf72d7c6cdede9b5ce631f181735599dab" or
       .database.task168.schemaSha256 == "1594b60981b035faee0a079522e7ac1632950ebc166c7a8084c432049f433c97" or
       .database.task168.schemaSha256 == "012d273c8134f51226375dfc97aa2e60d28483d1d3076b8ae6486fdf1396d012" or
       .database.task168.schemaSha256 == "cd63ac41c85c862d5fb8903146e0183dee92ac19e4dacfe7b200d373b36e760d" or
       .database.task168.schemaSha256 == "bb42ef9a40757b6877989b8cd883d461a714aebbcbd4591753acf0db757aba1a" or
       .database.task168.schemaSha256 == "41c6372ac1446a18c81c88035ad24702735fdc4f18a972f955a94756acaa44d7" or
       .database.task168.schemaSha256 == "7814e0de5f06aa5cef96bc515dff706767c39b2b01c545d164c5610456bd40cb" or
       .database.task168.schemaSha256 == "3caf90ad046677aaa8f8d9f2d7738bd7ee20bfb106b61802fe63189ef7ddc813" or
       .database.task168.schemaSha256 == "eef298c3f325d99eb5940e5a466cf6e37404c3291167afcefaa1c572a5ee7930" or
       .database.task168.schemaSha256 == "614e05114ddd39e059fc778b078c70a4d71d160c0af4b1a31c18df76d1cdc733" or
       .database.task168.schemaSha256 == "1eea17ce17f1150aa031cb3ef9cb492e4242375c98a4ad85ff2657a1c6e5d31d" or
       .database.task168.schemaSha256 == "aecd45691bb8d8836785e6a1794820e594966a128a151de987ee96d111b61dec" or
       .database.task168.schemaSha256 == "21f6da3c1a609b9352d662260064a63553145127fb124560156d8279ba074409" or
       .database.task168.schemaSha256 == "a43ac1dfb626b82f27406c6335a77b03e75ae5c6fc9991e9b0ea1072549de6e1" or
       .database.task168.schemaSha256 == "f0a8ce6e02421b02b5e36772dec0f183121064a02e2a976e7f9ee8d9965c954a" or
       .database.task168.schemaSha256 == "6643bf1329ddb0303c952c349d99965a200d79573660c39af027007da822834d" or
       .database.task168.schemaSha256 == "8a2399efed6aeb515ac9c24a41c4a180255dae4e74c67a6682b681fbe6c74618" or
       .database.task168.schemaSha256 == "a21cf68599a1c8f34a4f18a0e69f0557d201affc59689b315deb9d8d0716c576" or
       .database.task168.schemaSha256 == "b63d3222b1f3d0e1a3c8309f116cfd50eb28b624245685dbea2f7fff1f6ee2b9" or
       .database.task168.schemaSha256 == "47f0530160fa371bdab40affe880eed11201537565fb1af253b99d7c2fd5a23e" or
       .database.task168.schemaSha256 == "25c3ae304406a5be304731fc9d3aa4251d6a0faf77acbbbecf3f23a975ddd572" or
       .database.task168.schemaSha256 == "427caa0afabf17f9af55cbd42eac9ea004d22979d16bcdc1d70da325b25be40a" or
       .database.task168.schemaSha256 == "2aa71922bfc133e942f71467ce4ab8ec3a7b5aad43435c57d684c105dddcd7cc" or
       .database.task168.schemaSha256 == "89ccedfb1f48f088a5f61ceede57e7f520a4b40a7ad9862c3d817d4cefc84ae0" or
       .database.task168.schemaSha256 == "d54fe0c8c3415eabd9a363277afc8c5b20ff14a8bbae1c04fc943c1ba50df8b3" or
       .database.task168.schemaSha256 == "1f217e10790894fd23fb206aa4b8693c9fb8c35ceadd2e99e60a4a5731b33970" or
       .database.task168.schemaSha256 == "8776cccbf35b17cca2bd962cd44fe09fa98542c0395304b109e2a00f04684d0b" or
       .database.task168.schemaSha256 == "309ffb06dc57dea03709dc6910ebbe447f52006774c2f64ce9e82c8cef477627" or
       .database.task168.schemaSha256 == "198a61d224431648bd95928cdf2426b3493b3328f9d073677c228c13f1d6a7e3" or
       .database.task168.schemaSha256 == "a0d738fb7bd910b4d95ab07eac9b05946cd7d9821fde0e62782a3f57980e3bae" or
       .database.task168.schemaSha256 == "616ec82475046627e4e58c6982c6312e95ddfd38831e44c5629a8b7eaa3d443b" or
       .database.task168.schemaSha256 == "8f61189abd93224f4416733179af656caa3d7bbb56d3a6a8486b13ffddf9caa8" or
       .database.task168.schemaSha256 == "df8a6ccbc35ed1b90ee7fe10dab5f22ded1c6146a493baa3b2bd54fed2234cc2" or
       .database.task168.schemaSha256 == "f419153da99ef5650d472b280a319ecb910192519e238eabcc88ca04e8e74fbb" or
       .database.task168.schemaSha256 == "78f9430c0ce27da3b8b24207987ad2128d40e5865bf695637440d018484935c6" or
       .database.task168.schemaSha256 == "a0c882e7d5cb52239a0e8518cb4ed0a14bef14d4d178932e8fd471718ea7d2f0" or
       .database.task168.schemaSha256 == "dd27116a9286bf009467c8abfc7f56819f0c2b38c132bda07c862ad9743d7ffa" or
       .database.task168.schemaSha256 == "9ad39ea52c26ae3bd9071197f61b8b843043a6710d9c0c5e967ed9a6a5e781bf" or
       .database.task168.schemaSha256 == "d3b31009af609b5784d03abfbc4538b6d6ad45113b5439070828c57fd43c1b8e" or
       .database.task168.schemaSha256 == "4d4d142bb241acc1e1c7e38fdf23bcb7a13db2d58354ce6fb24d27e7b7c64451" or
       .database.task168.schemaSha256 == "fdb3444fb85c3a9c0915d4acf5dc92f45ff8944d45077f309e28c13b1ce259f3" or
       .database.task168.schemaSha256 == "50577963c9bb1a7e7afe72fb8622e4fb2e6e07b6ff24e66e1511f470211b66ab" or
       .database.task168.schemaSha256 == "c257669603d182d1a4c9d6bebdd533b3e4490461c7a309922234b73671282b98" or
       .database.task168.schemaSha256 == "b7a2b79a72cbff6e7e2f956b619a38be93368e14667e26464c2155ccaebe5069" or
       .database.task168.schemaSha256 == "75826363317ca8a92a9c50c679df52748d529073b5ce6473fc0cd4a27d5a6dbf" or
       .database.task168.schemaSha256 == "9f362c7d3fba91a088f13b218651b7d557c015b9e94bd919a34e00ff86101081" or
       .database.task168.schemaSha256 == "123a6ee19850f3f85fc2fea8b2ec15a210bcd39bac4f7c381d3dd5c707f7f79c" or
       .database.task168.schemaSha256 == "84655a510c3d7bbaf31d7933c6402cc803cc7ac95ff79f0c3119d58eac81d7ca" or
       .database.task168.schemaSha256 == "0de421f6df73961c5777554901ebb88d1a143bcbd7e2232709e43b3b0cd529e4" or
       .database.task168.schemaSha256 == "0958e9ed6482de217485d16fcce921407722b82e06cde6b25507de68eb336dc2" or
       .database.task168.schemaSha256 == "e4c1bf017271f91baa5f9c9117e74d54e062be94092533f30ff3a2dfcbe58dab" or
       .database.task168.schemaSha256 == "4b573ef00caa9a14139c38d1b89a7ad40d41ee9d11eae5c1e76f5c9ce834d106" or
       .database.task168.schemaSha256 == "31a1432d8503faa81fc6136b9fce162c4b19c80ce2c02697b20f07ef79884151" or
       .database.task168.schemaSha256 == "67638db5a02641bf1369eadc11deb9d22359983f07dc0c29ad5b5e5d7da7eaca" or
       .database.task168.schemaSha256 == "d47bc381f9292631bb370769f96ab9b8e717ea5f383f6c34dc30e3afd19a6ef9" or
       .database.task168.schemaSha256 == "aff45d7eaa4b78bba5b9b75fe4a6c08654143fafa5b5ccf15d673ef7ec4e6a43" or
       .database.task168.schemaSha256 == "c8c04d917f874a8e73b4aa55931375c3e89892717fac805c72cd8b46fffb41f8" or
       .database.task168.schemaSha256 == "0a5508b788a1d38beaf11f1c2be17078fdfe4a5b5cd03b4abd17aad93e06ea7f" or
       .database.task168.schemaSha256 == "b8af30b92d1042c31afb5d88a038ce259c6213fb9ce35370c5012502d0d33c99" or
       .database.task168.schemaSha256 == "f1209caebaeb9b5b7f9c7d655b9e64659455da3f5d73daa9eaebab460efba937" or
       .database.task168.schemaSha256 == "af2188381f21e5e62809fbbcfbbb729ac8a89c5cb529ddced842dff8f7e5ed84" or
       .database.task168.schemaSha256 == "8f992c73e56e5112c6805e47e2316d7db0553ba8c14dc7d60db0949923d0f616" or
       .database.task168.schemaSha256 == "4ea3794c4827949a515ea50d25732d0285a08ef03b0f82ab8a15f2da92266a0d" or
       .database.task168.schemaSha256 == "7611e24d188498ee9e96f1ec9c36a09f856ebd872cfcb0806af2ce20123df42e" or
       .database.task168.schemaSha256 == "f79ffb01dd9941ff7996a4923251c8fcb78ac1a5d62c53d9c23d1b99beda880e" or
       .database.task168.schemaSha256 == "cb7f7925dbcfd4b56219ab122dc18902fd213c5a62bcbac9b2a326e9dfba3af0" or
       .database.task168.schemaSha256 == "e1ecb6b6b1659f40cd3db89fbb8611909d7319968c78be320b5afc6aac96e318" or
       .database.task168.schemaSha256 == "b3bc8d90c79be502b837e09dc95a4906c0f3954a5f2c54001ef7f157741d0bef" or
       .database.task168.schemaSha256 == "4344777ca030e85f34e6b8e8bf6f5b6863338f33add82d88c2927b0e066b5bc1" or
       .database.task168.schemaSha256 == "64222ddd4a153a2a02db99827bfef522b7c156b2347983ee31af954a87423ac2" or
       .database.task168.schemaSha256 == "2e997540f4574fbce7e62df559fa5d1c48221f69c5065e63602d39ee901d82ba" or
       .database.task168.schemaSha256 == "dbb3d745b70b2ae825837d8639b8a7378192782475607efebd43f62b96bbf63b" or
       .database.task168.schemaSha256 == "8b6ec2b732047fdc2d7a440e2f55c13e2ba41b6714987d6dc734c78b88bf41c6" or
       .database.task168.schemaSha256 == "f8e640c60f57b186df490a1470334ed66b4e7c72bade9eb2ae0da3f038887d76" or
       .database.task168.schemaSha256 == "001e834c2cf16c3e0106aeb6291b12cfe545e979a711fbaf6a157b6c1ae7cb6b" or
       .database.task168.schemaSha256 == "393c75466c201902e71d400f9af76f4c0184add02a14543561c61371ceec847f" or
       .database.task168.schemaSha256 == "f24c1aea3ea60f9053230b7b4dd062c318b5c27135f5a3a5a2b83571cb7b71c3" or
       .database.task168.schemaSha256 == "49c1c6af0bbe8887671747d26963fc7f8acebf75682aca1437154bdee3dc4db0" or
       .database.task168.schemaSha256 == "990db3888d9f8bd012a94f8003d5e51e968cd3969dec27a591cc120e9994a11e" or
       .database.task168.schemaSha256 == "40d98233092f3d6b8dbbe9c601d2d7081ae6ec141b30cd703c00a03584474d3a" or
       .database.task168.schemaSha256 == "0f2588a68754399023e94bd171a0ceac4f1b3921c736ceea0ce7cc6efd2e174d" or
       .database.task168.schemaSha256 == "5c1f131cad5acefe13408405bdd222141cfaffdcf53de6a1599ed6a7008baf7d" or
       .database.task168.schemaSha256 == "65f3640c6129b81e1a503c6c5a2c11cbc79154e4e35acc598bed34f6110d50c1" or
       .database.task168.schemaSha256 == "e6fa0c33ed33f7d3cbda7e83a4373338a801edfd8acc2e02cc6db6b38f20fe01" or
       .database.task168.schemaSha256 == "063ef4cfd11e619251ee47426b88822e7757503702a0fdc407067e3f6ae74fd8" or
       .database.task168.schemaSha256 == "d33e16e5c14bdb09c43422a6216a7362bc3ff5c612c7d575e21c57047a3e4836" or
       .database.task168.schemaSha256 == "e205dab98105b25eae4555a8404f9cf801d5d733303658911ec706d0062c1418" or
       .database.task168.schemaSha256 == "b8a9f0f97d56de71b11baa0c076282462d6798f044be6adf5bcf1cb37a670fb4" or
       .database.task168.schemaSha256 == "2bb6829e361b7486531c407cccb16e24c11f50a77592b1703beb7677ab2e20f6" or
       .database.task168.schemaSha256 == "b0c1313b36e6a93e0f84a56a17e7950826bbd5f38b284f22eb72fb3570292960" or
       .database.task168.schemaSha256 == "82b78e0a3a1cbdb4fab8fd1809f7da903330ca0d6bd38dc97335189f5ce84112" or
       .database.task168.schemaSha256 == "082bac1bb887f76b131dbd17ac4acbb11979b79fdf2bcc957d18fc06db57b04f" or
       .database.task168.schemaSha256 == "1f9a9917691c053189e39f60af3640dfc4c4b8ff5ec62a29a32b500961893aad" or
       .database.task168.schemaSha256 == "3ec98b92af1b34477bb90bfc257e3f150fbeb14f9fe9cc568c4b05d07889edbb" or
       .database.task168.schemaSha256 == "7cb13512f128b7b6e5eaf8f474938b65b1f30782afb46b833967d7f9be9e6626" or
       .database.task168.schemaSha256 == "de8b01ba4d2aa2538dcc2879dd4af58dfa5356e6afc34694e5622c84b681a69f" or
       .database.task168.schemaSha256 == "c8c382bd8c3659e3d754703b12d4c55c5522b91af928cddfb3ae8649a8f2bc3e" or
       .database.task168.schemaSha256 == "df6fc250677a43c796ee145190b7053a2a7ed791f503f7e1940ddb7d3d214e16" or
       .database.task168.schemaSha256 == "23d87a502b12225fce2a6c5926cc272c14212da9da957cf4f5c26fb26b076644" or
       .database.task168.schemaSha256 == "887da0ea94d64d5c0ee6b51927f82a9022bfff97878b2e5094ad0d88ea05eaf3" or
       .database.task168.schemaSha256 == "96cf396f434e0fba80e9c2fa84e79ee347471ae56387ca6493b6d11f09c93a42" or
       .database.task168.schemaSha256 == "b4894d0eb9010482a1e4e7d0d142160e41e395826de0fbbb09402a4443a8abeb" or
       .database.task168.schemaSha256 == "f24a600c8720322b3222aa7563a92e7122620ed8b7ff9cdc7ef2e54b989ca04d" or
       .database.task168.schemaSha256 == "889825d76c637af8da4caa57542578363b8d08c6bec6a0eb43813c2416445f78") and
      .database.task168.runtimeClientSchemaSha256 == .database.task168.schemaSha256 and
      .database.task168.m11Sha256 == "08eac7347cbb10fcc4ef87d31d63bd9516d5bfda281dcf5730c4f0a1985d9323" and
      .images.api.repository == ($registry + "/teameet-alpha-v1-api") and
      .images.web.repository == ($registry + "/teameet-alpha-v1-web") and
      (.images.api.digest | test("^sha256:[0-9a-f]{64}$")) and
      (.images.web.digest | test("^sha256:[0-9a-f]{64}$")) and
      .images.api.uri == (.images.api.repository + "@" + .images.api.digest) and
      .images.web.uri == (.images.web.repository + "@" + .images.web.digest)
    ' "${manifest_file}" >/dev/null
}

# StageB-only. Unlike validate_alpha_release_manifest, the runner
# (deploy/task168-stage-b-migrate.sh) never calls this — its own jq
# validation (frozen, CLI contract §3) is already sufficient and
# exists precisely so this function is not a second, divergent validation
# path for the same manifest. This function is for the two places that
# create or re-verify a StageB manifest from the outside: the manifest
# builder (create-alpha-release-manifest.sh) and validate_stored_alpha_manifest
# below (used by restore/rollback once a StageB manifest can be active).
validate_alpha_stage_b_final_manifest() {
  local manifest_file="$1"
  local expected_sha="$2"
  local expected_version="$3"
  local expected_manifest_sha256="$4"
  local expected_registry="$5"
  local expected_schema_sha="$6"
  local expected_migrations_json="$7"
  local expected_predecessor_json="$8"
  local expected_rehearsal_json="$9"
  local expected_full_history_json="${10}"
  local actual_manifest_sha256

  actual_manifest_sha256="$(sha256sum "${manifest_file}" | awk '{print $1}')"
  if [[ "${actual_manifest_sha256}" != "${expected_manifest_sha256}" ]]; then
    echo "[alpha-release] StageB manifest checksum mismatch" >&2
    return 1
  fi

  jq -e \
    --arg sha "${expected_sha}" \
    --arg version "${expected_version}" \
    --arg registry "${expected_registry}" \
    --arg schema "${expected_schema_sha}" \
    --argjson migrations "${expected_migrations_json}" \
    --argjson predecessor "${expected_predecessor_json}" \
    --argjson rehearsal "${expected_rehearsal_json}" \
    --argjson fullHistory "${expected_full_history_json}" \
    '
      .schemaVersion == 1 and
      .environment == "alpha" and
      .release.sha == $sha and
      .release.version == $version and
      (.release.createdAt | type == "string" and length > 0) and
      .source.key == ("releases/task168-stage-b/" + $sha + ".tar.gz") and
      (.source.bucket | type == "string" and length > 0) and
      (.source.versionId | type == "string" and length > 0) and
      (.source.sha256 | test("^[0-9a-f]{64}$")) and
      .database.migrationPolicy == "task168-stageBFinal" and
      .database.rollbackMode == "backup-only" and
      .database.compatibilityCheck == "expand-contract-sql-v1" and
      .database.migrationValidatedFrom == null and
      .database.rollbackCompatibleWith == null and
      .database.task168.stage == "stageBFinal" and
      .database.task168.schemaSha256 == $schema and
      .database.task168.runtimeClientSchemaSha256 == $schema and
      .database.task168.recoveryFrom == null and
      .database.task168.rollbackTarget == null and
      .database.task168.migrations == $migrations and
      (.database.task168.migrations | length == 11) and
      (.database.task168.migrations | all((.name | test("^[0-9]{14}_[a-z0-9_]+$")) and (.sha256 | test("^[0-9a-f]{64}$")))) and
      ([.database.task168.migrations[].name] | unique | length == 11) and
      (.database.task168.fullMigrationHistory | length > 11) and
      (.database.task168.fullMigrationHistory | all((.name | test("^[0-9]{14}_[a-z0-9_]+$")) and (.sha256 | test("^[0-9a-f]{64}$")))) and
      .database.task168.fullMigrationHistory == $fullHistory and
      (.database.task168.resolvedMigrationAttemptsSha256 | test("^[0-9a-f]{64}$")) and
      (.database.task168.migrationLockSha256 | test("^[0-9a-f]{64}$")) and
      .database.task168.predecessor == $predecessor and
      (.database.task168.expectedRunningApiImage | type == "string") and
      (.database.task168.expectedRunningApiImage | startswith($registry + "/teameet-alpha-v1-api@")) and
      (.database.task168.expectedRunningApiImage | split("@") | length == 2 and (.[1] | test("^sha256:[0-9a-f]{64}$"))) and
      .database.task168.rehearsal == $rehearsal and
      .images.api.repository == ($registry + "/teameet-alpha-v1-api") and
      .images.web.repository == ($registry + "/teameet-alpha-v1-web") and
      (.images.api.digest | test("^sha256:[0-9a-f]{64}$")) and
      (.images.web.digest | test("^sha256:[0-9a-f]{64}$")) and
      .images.api.uri == (.images.api.repository + "@" + .images.api.digest) and
      .images.web.uri == (.images.web.repository + "@" + .images.web.digest) and
      .images.cutoverTool.repository == ($registry + "/teameet-alpha-v1-api") and
      (.images.cutoverTool.digest | test("^sha256:[0-9a-f]{64}$")) and
      .images.cutoverTool.uri == (.images.cutoverTool.repository + "@" + .images.cutoverTool.digest)
    ' "${manifest_file}" >/dev/null
}

# D-4. Branches on the manifest's own
# `.database.task168.stage` and dispatches to the matching validator. The
# StageB branch derives the six extra validate_alpha_stage_b_final_manifest
# arguments FROM THE SAME MANIFEST it is validating — this proves internal
# structural consistency (every field is well-formed and mutually
# consistent) but NOT agreement with an external authority (it cannot detect
# a manifest that is internally consistent but simply wrong, e.g. a stale
# predecessor.databaseIdentity nobody re-checked). Callers that hold an
# independently-sourced expectation (the manifest builder, at creation time)
# should call validate_alpha_stage_b_final_manifest directly instead.
validate_stored_alpha_manifest() {
  local manifest_file="$1"
  local expected_registry="$2"
  local expected_checksum="$3"
  local stored_sha
  local stored_version
  local stage

  stored_sha="$(jq -er '.release.sha' "${manifest_file}")"
  stored_version="$(jq -er '.release.version' "${manifest_file}")"
  stage="$(jq -r '.database.task168.stage // empty' "${manifest_file}")"

  case "${stage}" in
    final)
      validate_alpha_final_release_manifest \
        "${manifest_file}" "${stored_sha}" "${stored_version}" \
        "${expected_checksum}" "${expected_registry}"
      ;;
    stageBFinal)
      # The schema is the pinned final schema, not the manifest's own value:
      # deriving it from the file being validated would accept a stored
      # manifest carrying the wrong pin.
      validate_alpha_stage_b_final_manifest \
        "${manifest_file}" \
        "${stored_sha}" \
        "${stored_version}" \
        "${expected_checksum}" \
        "${expected_registry}" \
        "e44990c6d17e612b9d93e4ce41a6c5adaacb813ab3c67f75fd4f05b185736f46" \
        "$(jq -c '.database.task168.migrations' "${manifest_file}")" \
        "$(jq -c '.database.task168.predecessor' "${manifest_file}")" \
        "$(jq -c '.database.task168.rehearsal' "${manifest_file}")" \
        "$(jq -c '.database.task168.fullMigrationHistory' "${manifest_file}")"
      ;;
    stageAIntermediate)
      validate_alpha_release_manifest \
        "${manifest_file}" "${stored_sha}" "${stored_version}" \
        "${expected_checksum}" "${expected_registry}"
      ;;
    *)
      echo "[alpha-release] stored manifest has an unsupported Task 168 stage: ${stage:-<missing>}" >&2
      return 1
      ;;
  esac
}

validate_alpha_release_source_binding() {
  local manifest_file="$1"

  : "${ALPHA_SOURCE_BUCKET:?ALPHA_SOURCE_BUCKET is required}"
  : "${ALPHA_SOURCE_VERSION_ID:?ALPHA_SOURCE_VERSION_ID is required}"
  : "${ALPHA_SOURCE_SHA256:?ALPHA_SOURCE_SHA256 is required}"
  jq -e \
    --arg bucket "${ALPHA_SOURCE_BUCKET}" \
    --arg versionId "${ALPHA_SOURCE_VERSION_ID}" \
    --arg sha256 "${ALPHA_SOURCE_SHA256}" \
    '.source.bucket == $bucket and .source.versionId == $versionId and .source.sha256 == $sha256' \
    "${manifest_file}" >/dev/null
}

load_alpha_release_manifest() {
  local manifest_file="$1"

  export ALPHA_RELEASE_VERSION
  export ALPHA_RELEASE_SHA
  export ALPHA_API_IMAGE
  export ALPHA_WEB_IMAGE
  export ALPHA_TASK168_STAGE
  # 줄마다 `|| return 1` 이 필요하다 — 함수 반환값은 **마지막 대입**의 것이라, 앞의 셋이
  # 실패해도 마지막 하나만 성공하면 0 이 나갔다. 그러면 `ALPHA_API_IMAGE` 가 빈 문자열인
  # 채로 `pull_release_images` 가 `docker pull ""` 를 시도한다.
  ALPHA_RELEASE_VERSION="$(jq -er '.release.version' "${manifest_file}")" || return 1
  ALPHA_RELEASE_SHA="$(jq -er '.release.sha' "${manifest_file}")" || return 1
  ALPHA_API_IMAGE="$(jq -er '.images.api.uri' "${manifest_file}")" || return 1
  ALPHA_WEB_IMAGE="$(jq -er '.images.web.uri' "${manifest_file}")" || return 1
  ALPHA_TASK168_STAGE="$(jq -er '.database.task168.stage' "${manifest_file}")" || return 1
}
