package permissions

const CurrentSchemaVersion = 2

type Tier string

const (
	TierRead Tier = "read"
	TierFork Tier = "fork"
	TierEdit Tier = "edit"
)

type Capabilities struct {
	CanView          bool `json:"canView"`
	CanEditMain      bool `json:"canEditMain"`
	CanForkBranch    bool `json:"canForkBranch"`
	CanEditBranch    bool `json:"canEditBranch"`
	CanOpenPR        bool `json:"canOpenPR"`
	CanMergePR       bool `json:"canMergePR"`
	CanManageMembers bool `json:"canManageMembers"`
}

func IsValidTier(v string) bool {
	return v == string(TierRead) || v == string(TierFork) || v == string(TierEdit)
}

func GetCapabilities(tier Tier, isOwner bool) Capabilities {
	if isOwner {
		return Capabilities{
			CanView:          true,
			CanEditMain:      true,
			CanForkBranch:    true,
			CanEditBranch:    true,
			CanOpenPR:        true,
			CanMergePR:       true,
			CanManageMembers: true,
		}
	}

	switch tier {
	case TierEdit:
		return Capabilities{
			CanView:          true,
			CanEditMain:      true,
			CanForkBranch:    true,
			CanEditBranch:    true,
			CanOpenPR:        true,
			CanMergePR:       true,
			CanManageMembers: false,
		}
	case TierFork:
		return Capabilities{
			CanView:          true,
			CanEditMain:      false,
			CanForkBranch:    true,
			CanEditBranch:    true,
			CanOpenPR:        true,
			CanMergePR:       false,
			CanManageMembers: false,
		}
	default:
		return Capabilities{
			CanView:          true,
			CanEditMain:      false,
			CanForkBranch:    false,
			CanEditBranch:    false,
			CanOpenPR:        false,
			CanMergePR:       false,
			CanManageMembers: false,
		}
	}
}
