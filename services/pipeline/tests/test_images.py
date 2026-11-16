from src.seed.images import acceptable


def test_mythical_horse_is_not_the_rocket():
    assert not acceptable("rocket", "Pegasus", "Pegasus", "Winged horse in Greek mythology")[0]


def test_air_launched_rocket_article_is_accepted():
    assert acceptable("rocket", "Pegasus XL", "Pegasus (rocket)", "American air-launched rocket")[0]


def test_family_article_is_fine_but_a_different_variant_is_not():
    assert acceptable("rocket", "Titan IIIA", "Titan IIIA", "American expendable launch system")[0]
    assert not acceptable("rocket", "Scout A", "Scout (rocket family)", "Family of American rockets")[0]
    assert acceptable("rocket", "Delta II 6925", "Delta II", "American expendable launch vehicle")[0]
    assert not acceptable("rocket", "Atlas I", "Atlas V", "American expendable launch vehicle")[0]
    assert not acceptable("rocket", "Titan 34B", "Titan IIIB", "American expendable launch vehicle")[0]


def test_agency_needs_an_organisation_description():
    assert acceptable("agency", "Arianespace", "Arianespace", "French launch service company")[0]
    assert not acceptable("agency", "Energia", "Energia", "Soviet super-heavy lift launch vehicle")[0]


def test_agency_names_must_really_match():
    assert not acceptable("agency", "Space Services Inc.", "Made In Space, Inc.", "American company")[0]
    assert not acceptable("agency", "Korean Committee of Space Technology", "North Korean space program", "Space programme of North Korea")[0]
    assert acceptable("agency", "Israel Aerospace Industries", "Israel Aerospace Industries", "Israeli aerospace manufacturer")[0]
